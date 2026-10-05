# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = ["faster-whisper", "mutagen", "demucs", "numpy", "torch<2.9", "torchaudio<2.9", "num2words", "qwen-asr", "audio-separator[cpu]", "audioread"]
# ///
"""
autosync.py - erzeugt automatisch Wort-für-Wort-TTML-Dateien (AMLL-Format).

Start mit uv (installiert alles beim ersten Mal automatisch):
  uv run autosync.py "C:\\Musik\\Song.mp3"
  uv run autosync.py "C:\\Musik" --best
  uv run autosync.py song.mp3 --lyrics text.txt --lang en
Fenster zum Reinziehen der Dateien:  "TTML Auto-Sync.vbs" doppelklicken (oder uv run autosync_gui.py)

Ablauf pro Song:
  1. Fester Songtext (wird genau so übernommen): eingefügt / --lyrics > .txt neben dem Song.
  2. Gesang vom Beat trennen (Demucs, wird zwischengespeichert)
  3. Whisper hört den Gesang ab (zwischengespeichert), überhörte Abschnitte ein zweites Mal,
     Endlosschleifen ("who are you" 60x) werden gekürzt, "Wörter" in Stille verworfen.
  4. Ohne festen Text: das Gehörte bestimmt, WAS und WO gesungen wird; der im Song gespeicherte oder
     online gefundene Songtext (nur wenn er nachweislich passt) liefert die richtigen Wörter.
     Nicht gesungene Textzeilen fallen weg, verhörte Stellen ("play" statt "blade") und Wiederholungen
     bekommen die ähnlich klingende Textzeile in Text-Reihenfolge.
  5. Der Text wird Wort für Wort mit dem Gehörten abgeglichen: jede Zeile bekommt ein Zeitfenster.
  6. Präzise Ausrichtung pro Zeile in ihrem Fenster: wav2vec2/MMS-Forced-Alignment Buchstabe für
     Buchstabe (10-ms-Raster). Wo das Modell nichts hört (starke Effekte): Whisper-Wortzeiten oder
     gleichmäßiger Silbenfluss über den gesungenen Bereich.
  7. Hintergrundgesang (Wörter in Klammern) getrennt: Echos nach den Wörtern, die sie wiederholen.
  8. Wortenden über die Lautstärke der Gesangsspur (gehaltene Töne bleiben stehen).
"""
import argparse
import difflib
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
import unicodedata
import warnings
from pathlib import Path
from xml.sax.saxutils import escape

warnings.filterwarnings("ignore")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
if "gpu-env" in sys.executable:
    # GPU-Umgebung: PyTorch (ROCm/CUDA) und Whisper (CTranslate2) bringen je eine eigene OpenMP-Bibliothek mit;
    # ohne diese Einstellung bricht das Programm beim Laden von Whisper ab ("OMP: Error #15")
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")

AUDIO = {".mp3", ".flac", ".wav", ".m4a", ".ogg", ".opus", ".aac"}
SR = 16000
FPS = 100  # Lautstärke-Analyse: 10 ms pro Bild
# Zwischenspeicher (Gesangsspuren, Erkennung, Online-Texte, fertige Ergebnisse). Früher im Temp-Ordner.
CACHE = Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()) / "TTML-AutoSync" / "Cache"
_OLD_CACHE = Path(tempfile.gettempdir()) / "autosync_cache"
if _OLD_CACHE.is_dir() and not CACHE.exists():
    try:
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(_OLD_CACHE), str(CACHE))  # alten Zwischenspeicher übernehmen (nichts neu rechnen)
    except Exception:
        pass


def cache_size():
    """(Anzahl Dateien, Bytes) im Zwischenspeicher."""
    n = b = 0
    if CACHE.exists():
        for f in CACHE.rglob("*"):
            if f.is_file():
                n += 1
                b += f.stat().st_size
    return n, b


def clear_cache():
    """Zwischenspeicher komplett leeren. Gibt die freigegebenen Bytes zurück."""
    _, b = cache_size()
    shutil.rmtree(CACHE, ignore_errors=True)
    return b
DEBUG = False
DEVICE = "auto"  # "auto" = Grafikkarte, wenn nutzbar; "gpu"; "cpu" = immer Prozessor (App: "Rechnen auf")
SNAP = True  # Wortanfänge auf Silben-Einsätze legen
JOINT = True  # zusammenhängende Zeilen gemeinsam ausrichten
NO_WINDOW = 0x08000000 if os.name == "nt" else 0  # Unterprozesse ohne eigenes Konsolenfenster

# Ausrichtung
HOP = 320  # Ausrichtungsmodell: 20 ms pro Bild
UPS = 2  # für die Ausrichtung auf 10 ms verfeinert
VOICE = 0.08  # ab diesem Anteil der typischen Lautstärke gilt ein Bild als gesungen
SILENT_PEN = 6.0  # Strafe für Buchstaben in Stille
STAR_COST = -0.2  # Preis pro 10 ms für "gehört nicht zu dieser Zeile" am Fensterrand
PAD = 0.5  # Sekunden Spielraum um das Zeitfenster
SNAP_TOL = 0.08  # Wortanfang darf so weit zum nächsten Silben-Einsatz rücken (s)
SNAP_RUN = 0.2  # ... bei schnell wiederholten Wörtern und geschätzten Zeilen
STAR_VOICED = -1.0  # gemeinsame Ausrichtung: Gesang zwischen zwei Zeilen "gehört zu keiner Zeile" (teurer als Stille)
JOINT_GAP = 1.2  # Zeilen mit weniger Pause dazwischen werden gemeinsam ausgerichtet
JOINT_MAX = 6  # höchstens so viele Zeilen auf einmal
JOINT_TAIL = 4.0  # die letzte Zeile eines Blocks darf so weit nach hinten wandern (s)
CHARS = set("abcdefghijklmnopqrstuvwxyz'")
# Whisper-Halluzinationen: ganze Abschnitte, die nur aus so einer Phrase bestehen, werden verworfen.
# Verglichen wird normalisiert (klein, ohne Leer- und Satzzeichen). Eigene Phrasen: halluzinationen.txt
# neben diesem Skript, eine pro Zeile.
HALLU = {
    # Englisch
    "thankyou", "thankyouforwatching", "thanksforwatching", "thanksforlistening", "thankyouforlistening",
    "pleasesubscribe", "likeandsubscribe", "dontforgettosubscribe", "youtube", "music", "musicplaying",
    "applause", "you", "bye", "byebye", "seeyounexttime", "theend",
    # Deutsch
    "danke", "dankeschön", "dankefürszuschauen", "vielendankfürszuschauen", "biszumnächstenmal",
    "tschüss", "untertitelimauftragdeszdf2017", "untertitelimauftragdeszdf2018", "untertitelimauftragdeszdf2020",
    # Französisch / Spanisch / Italienisch / Portugiesisch
    "merci", "mercidavoirregardé", "graciasporver", "graciasporvereltvideo", "grazieperlavisione",
    "obrigadoporassistir",
    # Russisch / Japanisch / Chinesisch / Koreanisch
    "продолжениеследует", "спасибозапросмотр", "ご視聴ありがとうございました", "チャンネル登録お願いします",
    "谢谢观看", "感谢观看", "시청해주셔서감사합니다",
}
# Beginnt ein Abschnitt so, ist er ein Untertitel-Abspann aus den Trainingsdaten (nie gesungen).
HALLU_START = ("untertitelvon", "untertitelim", "untertitelder", "subtitlesby", "subtitlesmadeby", "captionsby",
               "soustitres", "soustitrage", "sottotitoli", "subtítulos", "legendaspor", "субтитры", "字幕")
HALLU_FILE = Path(__file__).with_name("halluzinationen.txt")
NO_SPEECH_MAX, LOGPROB_MIN = 0.6, -1.0  # Abschnitt verwerfen: wahrscheinlich keine Stimme UND unsicher
LOGPROB_HARD = -2.0  # ... oder so unsicher, dass es fast nur geraten ist
# Diagnose (--diagnose / Häkchen "Diagnose"): nur Messung, ändert nichts am Ergebnis
DIAG_ONSET_SEARCH = 0.30  # nächsten Silben-Einsatz so weit um den Zeilenanfang suchen (s), sonst leer
TRACK_LAG_WARN = 0.010  # Spurprüfung: Warnung ab diesem Versatz Gesangsspur <-> Original (s)
TRACK_LEN_WARN = 0.010  # ... bzw. dieser Längenabweichung (s)
# Gegenprobe: zweite Engine hört denselben Gesang. Verglichen werden die Wortanfänge jeder Zeile (Median der
# Abweichung, feste Verschiebung zwischen den Engines herausgerechnet). Wortenden sind bei Spracherkennern
# unzuverlässig (Whisper zieht sie über Pausen) und zählen deshalb nicht.
CROSS_TOL = 0.15  # Sekunden
# Qualitätswert 0-100 = gewichteter Mittelwert dieser Bausteine (fehlende Bausteine zählen nicht mit):
SCORE_WEIGHTS = {
    "text": 0.30,      # Anteil der Textwörter, die so auch gehört wurden (Text passt zum Gesang)
    "präzise": 0.30,   # Anteil der Zeilen, die das Buchstaben-Modell genau ausrichten konnte
    "sicher": 0.25,    # Anteil der Zeilen ohne Eintrag in der Prüfliste (nicht gehört / grob / Whisper-Zeiten)
    "einig": 0.15,     # nur mit Gegenprobe: Anteil der Zeilen, bei denen sich beide Engines einig sind
}
ONLINE_MIN = 0.30  # Online-Text wird genutzt, wenn mind. so viele Wörter genau so gehört wurden
ONLINE_WARN = 0.60  # darunter: Warnung (evtl. andere Songversion)
WHISPER_THREADS = 0  # 0 = alle Prozessor-Threads (die Gegenprobe im Hintergrund lässt der Haupt-Erkennung Luft)
WHISPER_BATCH = 0  # >0: faster-whisper "BatchedInferencePipeline" mit so vielen Stücken gleichzeitig (schneller,
                   # aber leicht andere Ergebnisse; Standard aus, siehe Vergleich mit compare_ttml.py)
VAD_FILTER = True  # Silero-VAD vor Whisper (in der App abschaltbar)
VAD_PARAMS = {"threshold": 0.35, "min_silence_duration_ms": 1000, "speech_pad_ms": 400}  # großzügig für Gesang


# ---------- Meldungen / Fortschritt (die App ersetzt diese beiden) ----------
class Cancelled(Exception):
    pass


class UI:
    cancel = False

    @staticmethod
    def log(msg):
        print(msg, flush=True)

    @staticmethod
    def progress(stage, frac):
        """stage: Name des Schritts, frac: 0..1 innerhalb dieses Schritts."""

    @classmethod
    def check(cls):
        if cls.cancel:
            raise Cancelled()


log = lambda msg: UI.log(msg)


TIMES = {}  # Dauer der Schritte des aktuellen Songs (für die Zeitübersicht am Ende)


def tick(label, t0):
    dt = time.perf_counter() - t0
    TIMES[label] = TIMES.get(label, 0.0) + dt
    log(f"  {label}: {dt:.0f} s")


def esc(s):
    return escape(s, {'"': "&quot;"})


def fmt(t):
    ms = max(0, round(t * 1000))
    m, ms = divmod(ms, 60000)
    return f"{m:02d}:{ms / 1000:06.3f}"


def short(text, n=70):
    """Text auf n Zeichen kürzen, an einer Wortgrenze, mit "…"."""
    text = " ".join(str(text).split())
    if len(text) <= n:
        return text
    cut = text[:n - 1].rsplit(" ", 1)[0] if " " in text[:n - 1] else text[:n - 1]
    return cut.rstrip(" ,;:-") + "…"


def mmss(t):
    return f"{int(t // 60)}:{int(t % 60):02d}"


def norm(w):
    return re.sub(r"[^\w]", "", w.lower())


def file_key(p, extra=""):
    p = Path(p)
    st = p.stat()
    return hashlib.sha1(f"{p.resolve()}|{st.st_size}|{st.st_mtime_ns}{extra}".encode()).hexdigest()[:16]


# ---------- Titel, Künstler, Songtext aus der Datei ----------
def split_name(stem, artist=""):
    """Dateiname -> (Titel, Interpret). Versteht "Interpret - Titel" und "Titel-Interpret"; ist der Interpret
    schon bekannt (Tag), entscheidet er, welcher Teil der Titel ist."""
    stem = re.sub(r"\s+", " ", stem.replace("_", " ")).strip()
    for sep in (" - ", " – ", " — ", "-"):
        if sep not in stem:
            continue
        parts = [x.strip() for x in stem.split(sep) if x.strip()]
        if len(parts) < 2:
            continue
        a = norm(artist)
        if a:
            if norm(parts[-1]) == a:
                return sep.join(parts[:-1]), artist
            if norm(parts[0]) == a:
                return sep.join(parts[1:]), artist
        if sep == "-":  # "Titel-Interpret" (ohne Leerzeichen), Bindestriche im Titel bleiben
            return "-".join(parts[:-1]), parts[-1]
        return sep.join(parts[1:]), parts[0]  # "Interpret - Titel"
    return stem, artist


def clean_title(title, artist):
    """Interpret aus dem Titel-Tag entfernen ("My Ordinary Life-The Living Tombstone" -> "My Ordinary Life")."""
    if artist and title:
        for a in {artist} | set(re.split(r"\s*(?:,|&| x | feat\.?| ft\.?)\s*", artist, flags=re.I)):
            if not a:
                continue
            ea = re.escape(a)
            t = re.sub(rf"^\s*{ea}\s*[-–—:]\s*|\s*[-–—]\s*{ea}\s*$", "", title, flags=re.I).strip()
            if t and t != title:
                return t
    return title


def get_tags(p):
    """Titel und Interpret: zuerst aus den Tags, der Dateiname nur als Ersatz."""
    title = artist = ""
    try:
        import mutagen
        f = mutagen.File(str(p), easy=True)
        if f:
            title = (f.get("title") or [""])[0]
            artist = (f.get("artist") or [""])[0]
    except Exception:
        pass
    if not title:
        title, artist = split_name(p.stem, artist)
    return clean_title(title.strip(), artist.strip()), artist.strip()


def embedded_lyrics(p):
    """Im Song gespeicherter Songtext (ID3 USLT/TXXX, FLAC/Ogg "lyrics", MP4 ©lyr), sonst None."""
    try:
        import mutagen
        f = mutagen.File(str(p))
    except Exception:
        return None
    if f is None or f.tags is None:
        return None
    tags = f.tags
    for k in list(tags.keys()):
        v = tags[k]
        if k.startswith("USLT") or k.upper() in ("TXXX:LYRICS", "TXXX:UNSYNCEDLYRICS", "LYRICS", "UNSYNCEDLYRICS",
                                                  "\xa9LYR"):
            text = getattr(v, "text", v)
            if isinstance(text, list):
                text = "\n".join(str(t) for t in text)
            if str(text).strip():
                return str(text)
    for k in list(tags.keys()):  # zeitsynchron gespeichert: nur den Text nehmen
        if k.startswith("SYLT"):
            text = "\n".join(t for t, _ in tags[k].text)
            if text.strip():
                return text
    return None


def clean_lyrics(text):
    """Entfernt Genius-Reste: Kopfzeile "... Lyrics", "You might also like" samt Song-Empfehlungen, "Embed"."""
    out, skip = [], False
    for n, raw in enumerate(text.replace("\r\n", "\n").split("\n")):
        s = raw.strip()
        if n == 0 and re.search(r"(Contributors?|Lyrics)\s*$", s) and not s.startswith("["):
            continue
        if re.fullmatch(r"you might also like", s, re.I):
            skip = True
            continue
        if skip:
            if not s or s.startswith("["):
                skip = False
            else:
                continue
        s = re.sub(r"\d*\s*Embed$", "", s)
        out.append(s)
    return "\n".join(out)


def singers_of(header):
    """"[Chorus: Juice WRLD & Halsey]" -> ["Juice WRLD", "Halsey"]; "[Chorus]" -> []."""
    m = re.fullmatch(r"\[[^\]:]*:\s*([^\]]+)\]", header.strip())
    if not m:
        return []
    names = re.split(r"\s*(?:&|,|\+|/|\bx\b|\band\b|\bund\b|\bwith\b)\s*", m.group(1), flags=re.I)
    return [n.strip() for n in names if n.strip() and not re.fullmatch(r"(?i)all|both|alle|beide", n.strip())]


def parse_lyrics(text):
    """Text -> Liste von {"agent", "words", "singer"}. Entfernt [Abschnitte] und Markdown-Links.
    Duette: Kopfzeilen mit Sängern ("[Verse 1: Juice WRLD]", "[Chorus: Juice WRLD & Halsey]") -> erster Sänger v1,
    jeder weitere eigene Sänger v2, v3 ..., mehrere zugleich -> Gruppe v1000. Kopfzeile ohne Namen: Sänger bleibt.
    "v1:"/"v2:" am Zeilenanfang geht vor. Ohne Sängerangaben ist alles v1."""
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", clean_lyrics(text))
    lines, ids, cur = [], {}, ("v1", None)
    for raw in text.splitlines():
        s = raw.strip()
        if not s:
            continue
        if re.fullmatch(r"\[[^\]]*\]", s):
            names = singers_of(s)
            if len(names) == 1:
                key = names[0].lower()
                if key not in ids:
                    ids[key] = (f"v{len(ids) + 1}", names[0])
                cur = ids[key]
            elif len(names) > 1:
                cur = ("v1000", " & ".join(names))
            continue
        agent, singer = cur
        m = re.match(r"^v([12]):\s*", s, re.I)
        if m:
            agent, singer = "v" + m.group(1), None
            s = s[m.end():]
        words = s.split()
        if words:
            lines.append({"agent": agent, "words": words, "singer": singer})
    return lines


# ---------- Audio ----------
def load_arr(path):
    """Audio als 16-kHz-Mono-Array (eigene Dekodierung, unabhängig von der PyAV-Version)."""
    import numpy as np
    try:
        import av
        with av.open(str(path)) as c:
            rs = av.AudioResampler(format="s16", layout="mono", rate=SR)
            parts = []
            for fr in c.decode(audio=0):
                parts += [f.to_ndarray().reshape(-1) for f in rs.resample(fr)]
            parts += [f.to_ndarray().reshape(-1) for f in rs.resample(None)]
        return np.concatenate(parts).astype(np.float32) / 32768.0
    except Exception:
        pass
    try:  # Notlösung über ffmpeg
        raw = subprocess.run(["ffmpeg", "-nostdin", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"],
                             capture_output=True, check=True, creationflags=NO_WINDOW).stdout
        return np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0
    except Exception as e:
        log(f"  Audio konnte nicht gelesen werden ({e}).")
        return None


def separate_vocals(p, tmp, name):
    """Demucs in eigenem Prozess (ohne Fenster), Fortschritt wird mitgelesen."""
    cmd = [sys.executable, "-m", "demucs", "-n", name, "--two-stems=vocals", "-o", str(tmp), str(p)]
    env, i = dict(os.environ), gpu_index()
    if i is not None:  # nur diese Grafikkarte sichtbar machen (AMD: sonst evtl. die eingebaute Grafik)
        cmd[3:3] = ["-d", "cuda"]
        env["HIP_VISIBLE_DEVICES"] = env["CUDA_VISIBLE_DEVICES"] = str(i)
    else:
        cmd[3:3] = ["-d", "cpu"]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=NO_WINDOW, env=env)
    buf, tail, shown = b"", [], -10
    try:
        while True:
            UI.check()
            ch = proc.stdout.read(1)
            if not ch:
                break
            if ch in (b"\r", b"\n"):
                line = buf.decode("utf-8", "replace").strip()
                buf = b""
                if not line:
                    continue
                tail = (tail + [line])[-5:]
                m = re.search(r"(\d+)%\|", line)
                if m:
                    pct = int(m.group(1))
                    UI.progress("Gesang trennen", pct / 100)
                    if pct >= shown + 10:
                        shown = pct - pct % 10
                        log(f"    Trennung {pct} %")
            else:
                buf += ch
    except Cancelled:
        proc.kill()
        raise
    if proc.wait() != 0:
        raise RuntimeError("Demucs: " + " | ".join(tail[-2:]))
    hits = list(Path(tmp).rglob("vocals.*"))
    if not hits:
        raise RuntimeError("keine Gesangsspur erzeugt")
    return str(hits[0])


_seps = {}  # geladene Trennmodelle (bleiben für alle Songs eines Laufs geladen)
# Trennmodelle: Name -> (Anzeige, Paket). Standard: Demucs fein (Vergleich an 4 Songs: gleich gut oder leicht
# besser als Demucs, mit Grafikkarte ca. 17 s mehr pro Song; vom Nutzer als Standard gewählt)
SEP_DEFAULT = "htdemucs_ft"
SEP_MODELS = {
    "htdemucs_ft": ("Demucs fein (Standard)", "demucs"),
    "htdemucs": ("Demucs schnell", "demucs"),
    "model_bs_roformer_ep_317_sdr_12.9755.ckpt": ("BS-RoFormer (sehr sauber)", "audio-separator"),
}
SEP_DIR = CACHE.parent / "Trennmodelle"  # Modelldateien von audio-separator
ROFORMER_AUTOCAST = True  # float16 auf der Grafikkarte (deutlich schneller)
ROFORMER_OVERLAP = None  # None = wie das Modell vorgibt (4); 2 = etwa doppelt so schnell (Verse: "Trennung schneller")
DEMUCS_GPU_GB = 1.5  # so viel freier Grafikspeicher sollte für Demucs da sein


def release_separators():
    """Trennmodelle entladen und Grafikspeicher freigeben (Ende des Laufs, Abbrechen)."""
    if not _seps:
        return
    _seps.clear()
    import gc
    gc.collect()
    try:
        import torch
        if gpu_index() is not None:
            torch.cuda.empty_cache()
    except Exception:
        pass


def separator(name):
    """Demucs-Trenner laden (einmal pro Lauf) - gleiche Einstellungen wie der Befehl "python -m demucs"."""
    from demucs.api import Separator
    dev = torch_device()
    if dev != "cpu":
        import torch
        free = torch.cuda.mem_get_info(gpu_index())[0] / 1e9
        if free < DEMUCS_GPU_GB:
            log(f"  WARNUNG: nur {free:.1f} GB Grafikspeicher frei (Demucs braucht ca. {DEMUCS_GPU_GB:.1f} GB), "
                f"trenne auf dem Prozessor.")
            dev = "cpu"
    key = (name, dev)
    if key not in _seps:
        for k in [k for k in _seps if k[0] == name]:
            _seps.pop(k)
        t0 = time.perf_counter()
        _seps[key] = Separator(model=name, device=dev, shifts=1, split=True, overlap=0.25, jobs=0, progress=False)
        log(f"    Trennmodell {name} geladen ({'Grafikkarte' if dev != 'cpu' else 'Prozessor'}, "
            f"{time.perf_counter() - t0:.0f} s) - bleibt für weitere Songs geladen")
    return _seps[key]


def roformer(name):
    """audio-separator (RoFormer-Modelle) laden; bleibt für den Lauf geladen."""
    key = (name, torch_device(), ROFORMER_OVERLAP)
    if key not in _seps:
        from audio_separator.separator import Separator as ASep
        gpu_index()  # richtige Grafikkarte als Standard setzen (AMD: nicht die eingebaute Grafik)
        t0 = time.perf_counter()
        SEP_DIR.mkdir(parents=True, exist_ok=True)
        log(f"    Lade Trennmodell {SEP_MODELS.get(name, (name,))[0]} (beim ersten Mal Download) ...")
        extra = {}
        if ROFORMER_OVERLAP:
            extra["mdxc_params"] = {"segment_size": 256, "override_model_segment_size": False, "batch_size": 1,
                                    "overlap": int(ROFORMER_OVERLAP), "pitch_shift": 0}
        sep = ASep(model_file_dir=str(SEP_DIR), output_dir=str(Path(tempfile.gettempdir()) / "autosync_sep"),
                   output_single_stem="Vocals", output_format="WAV", log_level=40, use_autocast=ROFORMER_AUTOCAST,
                   **extra)
        sep.load_model(model_filename=name)
        _seps[key] = sep
        log(f"    Trennmodell geladen ({time.perf_counter() - t0:.0f} s) - bleibt für weitere Songs geladen")
    return _seps[key]


def separate_roformer(p, out, name):
    """Gesang mit audio-separator (z. B. BS-RoFormer). Abbrechen wirkt erst nach diesem Schritt."""
    sep = roformer(name)
    UI.progress("Gesang trennen", 0.1)
    Path(sep.output_dir).mkdir(parents=True, exist_ok=True)
    files = sep.separate(str(p))
    got = [Path(f) if Path(f).is_absolute() else Path(sep.output_dir) / f for f in files]
    got = [f for f in got if f.exists()]
    if not got:
        raise RuntimeError("keine Gesangsspur erzeugt")
    shutil.move(str(got[0]), str(out))
    for f in got[1:]:
        f.unlink(missing_ok=True)
    UI.check()
    return str(out)


def separate_inproc(p, out, name):
    """Demucs im selben Prozess (Modell bleibt geladen). Ergebnis wie "python -m demucs --two-stems=vocals"."""
    if SEP_MODELS.get(name, ("", "demucs"))[1] == "audio-separator":
        return separate_roformer(p, out, name)
    from demucs.audio import save_audio
    sep = separator(name)
    shown = [-10]

    def cb(d):
        UI.check()  # Abbrechen zwischen zwei Stücken
        n = max(1, d.get("models", 1))
        frac = (d.get("model_idx_in_bag", 0) + d.get("segment_offset", 0) / max(1, d.get("audio_length", 1))) / n
        UI.progress("Gesang trennen", min(1.0, frac))
        pct = int(frac * 100)
        if pct >= shown[0] + 10:
            shown[0] = pct - pct % 10
            log(f"    Trennung {shown[0]} %")
    sep.update_parameter(callback=cb)
    try:
        _, res = sep.separate_audio_file(Path(p))
    except Exception as e:
        if "out of memory" in str(e).lower() and str(getattr(sep, "_device", "cpu")) != "cpu":
            log("  WARNUNG: Grafikspeicher reicht nicht für die Trennung, wiederhole auf dem Prozessor.")
            _seps.clear()
            import torch
            torch.cuda.empty_cache()
            from demucs.api import Separator
            sep = _seps[(name, "cpu")] = Separator(model=name, device="cpu", shifts=1, split=True, overlap=0.25,
                                                    jobs=0, progress=False, callback=cb)
            _, res = sep.separate_audio_file(Path(p))
        else:
            raise
    save_audio(res["vocals"], str(out), samplerate=sep.samplerate, clip="rescale", as_float=False,
               bits_per_sample=16)
    return str(out)


def cached_vocals(p, name="htdemucs"):
    CACHE.mkdir(parents=True, exist_ok=True)
    ov = f"|ov{ROFORMER_OVERLAP}" if ROFORMER_OVERLAP and SEP_MODELS.get(name, ("", ""))[1] == "audio-separator" else ""
    f = CACHE / f"{file_key(p, ('' if name == 'htdemucs' else '|' + name) + ov)}.wav"
    if f.exists():
        log("  Gesangsspur aus Zwischenspeicher")
        return str(f)
    tmp = f.with_name(f.stem + ".part.wav")
    try:
        separate_inproc(p, tmp, name)
        os.replace(tmp, f)
    except Cancelled:
        tmp.unlink(missing_ok=True)
        raise
    except Exception as e:  # Rückfall: wie früher als eigener Prozess
        tmp.unlink(missing_ok=True)
        if SEP_MODELS.get(name, ("", "demucs"))[1] != "demucs":
            raise
        log(f"    Trennung im Programm nicht möglich ({type(e).__name__}: {e}), nutze eigenen Prozess")
        with tempfile.TemporaryDirectory() as td:
            shutil.copy(separate_vocals(p, td, name), f)
    return str(f)


def vocal_env(arr):
    """Lautstärke pro 10 ms."""
    import numpy as np
    hop = SR // FPS
    n = len(arr) // hop
    x = np.asarray(arr[:n * hop], dtype=np.float32).reshape(n, hop)
    return np.sqrt((x * x).mean(axis=1) + 1e-12)


def loudness_floor(env):
    import numpy as np
    return VOICE * float(np.percentile(env, 95))


def onsets(arr, env):
    """Silben-Einsätze in der Gesangsspur (spektraler Fluss, 10-ms-Raster).
    Gibt (Zeiten in s, Stärke 0..~1) zurück. Nur wo gesungen wird."""
    import numpy as np
    hop, n = SR // FPS, 512
    frames = len(arr) // hop
    x = np.pad(np.asarray(arr, dtype=np.float32), (n // 2, n // 2))
    win = np.hanning(n).astype(np.float32)
    flux = np.zeros(frames, dtype=np.float32)
    prev = None
    for c in range(0, frames, 2000):
        idx = np.arange(n)[None, :] + hop * np.arange(c, min(frames, c + 2000))[:, None]
        spec = np.abs(np.fft.rfft(x[idx] * win, axis=1))[:, 2:130]  # ~60 Hz - 4 kHz
        lg = np.log1p(1000.0 * spec)
        if prev is not None:
            lg = np.vstack([prev[None], lg])
        d = np.maximum(0.0, np.diff(lg, axis=0)).sum(axis=1)
        flux[c + (0 if prev is not None else 1):c + (0 if prev is not None else 1) + len(d)] = d
        prev = lg[-1]
    k = np.ones(101, dtype=np.float32) / 101
    base = np.convolve(flux, k, mode="same")  # gleitender Mittelwert über 1 s
    ref = float(np.percentile(flux, 98)) + 1e-9
    loud = loudness_floor(env)
    ts, ss = [], []
    for t in range(3, frames - 3):
        f = flux[t]
        if f < 1.3 * base[t] or f <= 0.08 * ref or f < flux[max(0, t - 5):t + 6].max():
            continue
        if not (env[t:t + 8] > loud).any():
            continue
        b = t  # Beginn des Anstiegs (der Gipfel liegt schon im Vokal)
        while b > t - 6 and b > 0 and flux[b - 1] < flux[b] and flux[b - 1] > 0.3 * f:
            b -= 1
        ts.append(b / FPS)
        ss.append(min(1.5, (f - base[t]) / ref))
    return np.array(ts), np.array(ss)


# ---------- Whisper: was wird gesungen? ----------
class Segment:
    """Einheitliches Ergebnis jeder Erkennungs-Engine: ein Abschnitt mit Text, Start, Ende (Sekunden, relativ zum
    Ausschnitt) und Wörtern: Liste von (Wort, Start, Ende, Sicherheit 0..1); ein Wort, das an das vorige anschließt
    (Wortstück), beginnt ohne Leerzeichen. no_speech_prob/avg_logprob: nur wenn die Engine sie liefert (sonst None).
    timed=False: nur Abschnittszeiten, die Wortzeiten sind gleichmäßig verteilt (grob)."""
    __slots__ = ("text", "start", "end", "words", "no_speech_prob", "avg_logprob", "timed")

    def __init__(self, text, start, end, words, no_speech_prob=None, avg_logprob=None, timed=True):
        self.text, self.start, self.end, self.words = text, start, end, words
        self.no_speech_prob, self.avg_logprob, self.timed = no_speech_prob, avg_logprob, timed


class Recognizer:
    """Schnittstelle für Spracherkennungs-Engines (z. B. später Qwen3-ASR oder MOSS-Music).
    transcribe() gibt (Abschnitte als Generator von Segment, erkannte Sprache) zurück.
    lang None = Sprache selbst erkennen, vad = Stille vorher ausfiltern."""
    name = "?"
    device = "cpu"
    label = "?"

    def transcribe(self, audio, lang, vad):
        raise NotImplementedError

    def release(self):
        """Modell entladen und (Grafik-)Speicher freigeben."""
        import gc
        for k in list(vars(self)):
            if k not in ("name", "device", "label"):
                setattr(self, k, None)
        gc.collect()
        try:
            import torch
            if gpu_index() is not None:
                torch.cuda.empty_cache()
        except Exception:
            pass


class WhisperRecognizer(Recognizer):
    """faster-whisper (CTranslate2). Modellname oder Ordner mit einem umgewandelten Modell."""

    def __init__(self, name):
        from faster_whisper import WhisperModel
        self.name, self.label = name, f"Whisper {name}"
        log(f"  Lade Spracherkennung '{name}' (beim ersten Mal Download, ca. 1,6 GB) ...")
        self.w = None
        try:
            if whisper_on_gpu():
                self.w = WhisperModel(name, device="cuda", compute_type="float16")
                self.device = f"Grafikkarte (CUDA)"
        except Exception as e:
            log(f"    Whisper auf der Grafikkarte nicht möglich ({type(e).__name__}), nutze den Prozessor")
            self.w = None
        if self.w is None:
            threads = WHISPER_THREADS or os.cpu_count() or 4
            self.w = WhisperModel(name, device="cpu", compute_type="int8", cpu_threads=threads)
            self.device = f"CPU ({threads} Threads, int8)"
        log(f"    Spracherkennung läuft auf: {self.device}")

    def transcribe(self, audio, lang, vad):
        if WHISPER_BATCH > 0 and len(audio) > 30 * SR:
            from faster_whisper import BatchedInferencePipeline
            if getattr(self, "batched", None) is None:
                self.batched = BatchedInferencePipeline(self.w)
            clips = None if vad else [{"start": k, "end": min(len(audio), k + 30 * SR)} for k in range(0, len(audio), 30 * SR)]
            it, info = self.batched.transcribe(
                audio, language=lang, multilingual=lang is None, word_timestamps=True, beam_size=5,
                condition_on_previous_text=False, without_timestamps=False, batch_size=WHISPER_BATCH,
                vad_filter=vad, vad_parameters=VAD_PARAMS if vad else None, clip_timestamps=clips)
        else:
            it, info = self.w.transcribe(
                audio, language=lang, multilingual=lang is None, word_timestamps=True, beam_size=5,
                condition_on_previous_text=False,  # kein Weiterschreiben alter Zeilen -> keine Schleifen
                vad_filter=vad, vad_parameters=VAD_PARAMS if vad else None)

        def gen():
            for s in it:
                yield Segment(s.text, float(s.start), float(s.end),
                              [(w.word, float(w.start), float(w.end), float(w.probability)) for w in s.words or []],
                              s.no_speech_prob, s.avg_logprob)
        return gen(), getattr(info, "language", None) or lang


# App-Sprachcode -> Sprachname bei Qwen3-ASR (Liste aus qwen_asr.inference.utils.SUPPORTED_LANGUAGES)
QWEN_LANGS = {"en": "English", "de": "German", "es": "Spanish", "fr": "French", "it": "Italian", "pt": "Portuguese",
              "nl": "Dutch", "pl": "Polish", "tr": "Turkish", "ru": "Russian", "ja": "Japanese", "ko": "Korean",
              "zh": "Chinese", "ar": "Arabic", "hi": "Hindi", "id": "Indonesian", "th": "Thai", "vi": "Vietnamese",
              "ms": "Malay", "sv": "Swedish", "da": "Danish", "fi": "Finnish", "cs": "Czech", "fa": "Persian",
              "el": "Greek", "ro": "Romanian", "hu": "Hungarian", "mk": "Macedonian", "tl": "Filipino",
              "yue": "Cantonese"}
QWEN_CODES = {v: k for k, v in QWEN_LANGS.items()}
# Der Qwen3-ForcedAligner (Wortzeiten) kann nur diese Sprachen, sonst gibt es nur Abschnittszeiten
QWEN_ALIGN_LANGS = {"Chinese", "English", "Cantonese", "French", "German", "Italian", "Japanese", "Korean",
                    "Portuguese", "Russian", "Spanish"}
QWEN_ALIGNER = "Qwen/Qwen3-ForcedAligner-0.6B"
QWEN_GB = {"Qwen/Qwen3-ASR-0.6B": 2.0, "Qwen/Qwen3-ASR-1.7B": 5.0}  # Grafikspeicher (FP16), laut Modellkarte
QWEN_ALIGNER_GB = 1.5
QWEN_CHUNK = 60.0  # Sekunden pro Aufruf (Doku: max. 1200 s ohne, 180 s mit Wortzeiten); kurz = Abbrechen reagiert schneller


class QwenRecognizer(Recognizer):
    """Qwen3-ASR (Gesang-tauglich) über das Paket qwen-asr, Wortzeiten über Qwen3-ForcedAligner-0.6B."""

    def __init__(self, name):
        import torch
        from qwen_asr import Qwen3ASRModel
        self.name, self.label = name, name.split("/")[-1]
        need = QWEN_GB.get(name, 5.0) + QWEN_ALIGNER_GB
        dev, dtype = "cpu", torch.float32
        i = gpu_index()
        if i is not None:
            free = torch.cuda.mem_get_info(i)[0] / 1e9
            if free >= need:
                # AMD (ROCm): bfloat16-Faltungen fehlen für manche Radeon-Chips ("invalid device function") -> float16
                dev = f"cuda:{i}"
                dtype = torch.float16 if getattr(torch.version, "hip", None) else torch.bfloat16
                self.device = f"Grafikkarte {gpu_name()}, {free:.1f} GB frei"
            else:
                log(f"  WARNUNG: Nur {free:.1f} GB Grafikspeicher frei, {self.label} braucht ca. {need:.1f} GB "
                    f"(mit Wortzeiten). Rechne auf dem Prozessor.")
        if dev == "cpu":
            if "1.7B" in name:
                log("  Hinweis: Qwen3-ASR 1.7B auf dem Prozessor ist langsam (etwa 1-2x Songlänge). "
                    "0.6B ist auf dem Prozessor etwa so schnell wie Whisper.")
            self.device = f"CPU ({os.cpu_count()} Threads, float32)"
        size = {"Qwen/Qwen3-ASR-0.6B": "ca. 1,9 GB", "Qwen/Qwen3-ASR-1.7B": "ca. 4,7 GB"}.get(name, "")
        log(f"  Lade {self.label} + Qwen3-ForcedAligner-0.6B (beim ersten Mal Download {size} + ca. 1,8 GB, "
            f"das kann etwas dauern) ...")
        t0 = time.perf_counter()
        try:
            from huggingface_hub.utils import disable_progress_bars, enable_progress_bars
            enable_progress_bars()  # Download-Fortschritt im Protokoll sichtbar
        except Exception:
            disable_progress_bars = None
        try:
            self.m = Qwen3ASRModel.from_pretrained(
                name, dtype=dtype, device_map=dev, max_inference_batch_size=1, max_new_tokens=1024,
                forced_aligner=QWEN_ALIGNER, forced_aligner_kwargs=dict(dtype=dtype, device_map=dev))
        except Exception as e:
            raise RuntimeError(f"{self.label} konnte nicht geladen werden ({type(e).__name__}: {e}). Internet "
                               f"und freien Speicher prüfen oder bei \"Erkennung\" Whisper wählen.") from e
        finally:
            if disable_progress_bars:
                disable_progress_bars()
        log(f"    {self.label} geladen in {time.perf_counter() - t0:.0f} s, läuft auf: {self.device}")

    def transcribe(self, audio, lang, vad):
        """Stückweise (an leisen Stellen, ohne Überlappung -> keine doppelten Wörter) erkennen."""
        import numpy as np
        import torch
        from qwen_asr.inference.utils import split_audio_into_chunks
        audio = np.asarray(audio, dtype=np.float32)
        qlang = QWEN_LANGS.get(lang) if lang else None
        if lang and not qlang:
            log(f"  Hinweis: Sprache '{lang}' kennt Qwen3-ASR nicht, nutze automatische Erkennung.")
        self.lang = lang
        parts = split_audio_into_chunks(audio, SR, QWEN_CHUNK) if len(audio) > QWEN_CHUNK * SR else [(audio, 0.0)]
        env = vocal_env(audio) if len(audio) >= SR // FPS else None
        loud = loudness_floor(env) if env is not None and len(env) else 0.0

        def gen():
            for wav, off in parts:
                UI.check()
                if vad and env is not None:  # stille Stücke gar nicht erst abhören (Qwen erfindet dort gern Text)
                    e = env[int(off * FPS):int((off + len(wav) / SR) * FPS)]
                    if not len(e) or (e > loud).mean() < 0.02:
                        continue
                stamps = qlang in QWEN_ALIGN_LANGS if qlang else True
                # AMD (ROCm): MIOpen hat für die Faltungen im Qwen-Audioteil auf manchen Radeon-Chips keinen Kernel
                # ("invalid device function") -> dort PyTorchs eigene Faltung nutzen
                with torch.backends.cudnn.flags(enabled=not getattr(torch.version, "hip", None)):
                    r = self.m.transcribe(audio=(wav, SR), language=qlang, return_time_stamps=stamps)[0]
                if r.language:
                    self.lang = QWEN_CODES.get(str(r.language).split(",")[0].strip(), self.lang)
                text = (r.text or "").strip()
                if not text:
                    continue
                items = list(r.time_stamps or []) if stamps else []  # leer: nur Abschnittszeiten
                yield from qwen_segments(text, items, off, len(wav) / SR)
        return gen(), lang

    def release(self):
        Recognizer.release(self)


def qwen_segments(text, items, off, dur):
    """Qwen-Text + Wortzeiten (Aligner) -> Segmente wie bei Whisper: an Pausen > 0,8 s oder nach 14 Wörtern teilen.
    Satzzeichen aus dem Text werden den Aligner-Wörtern wieder angehängt."""
    toks = text.split()
    if not items:  # keine Wortzeiten: gleichmäßig über das Stück (grob, die Ausrichtung verfeinert)
        if not toks:
            return
        step = dur / len(toks)
        words = [(" " + w, off + k * step, off + (k + 1) * step, 0.5) for k, w in enumerate(toks)]
        yield Segment(text, off, off + dur, words, timed=False)
        return
    # Aligner-Wörter (ohne Satzzeichen) den Text-Wörtern zuordnen
    words, ti = [], 0
    for it in items:
        w = str(it.text).strip()
        if not w:
            continue
        shown = w
        for k in range(ti, min(ti + 4, len(toks))):
            if norm(toks[k]) == norm(w):
                shown, ti = toks[k], k + 1
                break
        words.append([shown, off + float(it.start_time), off + max(float(it.end_time), float(it.start_time) + 0.02)])
    cur = []
    for w in words:
        if cur and (w[1] - cur[-1][2] > 0.8 or len(cur) >= 14):
            yield Segment(" ".join(x[0] for x in cur), cur[0][1], cur[-1][2], [(" " + x[0], x[1], x[2], 0.8) for x in cur])
            cur = []
        cur.append(w)
    if cur:
        yield Segment(" ".join(x[0] for x in cur), cur[0][1], cur[-1][2], [(" " + x[0], x[1], x[2], 0.8) for x in cur])


ENGINES = {"whisper": WhisperRecognizer, "qwen": QwenRecognizer}  # weitere Engines hier eintragen
# Anzeige in der App -> (Engine, Modell)
RECOGNIZERS = {"Whisper large-v3-turbo": ("whisper", "large-v3-turbo"), "Whisper large-v3": ("whisper", "large-v3"),
               "Whisper medium": ("whisper", "medium"), "Whisper small": ("whisper", "small"),
               "Qwen3-ASR 0.6B": ("qwen", "Qwen/Qwen3-ASR-0.6B"), "Qwen3-ASR 1.7B": ("qwen", "Qwen/Qwen3-ASR-1.7B")}


class Models:
    """Lädt die Erkennung erst, wenn sie gebraucht wird, und behält sie für weitere Songs.
    name: Whisper-Modellname, Qwen-Modell ("Qwen/Qwen3-ASR-0.6B") oder Anzeigename aus RECOGNIZERS."""

    def __init__(self, name, engine=None):
        if name in RECOGNIZERS:
            engine, name = RECOGNIZERS[name]
        self.engine = engine or ("qwen" if "qwen" in name.lower() else "whisper")
        self.name, self.r = name, None

    @property
    def key(self):
        """Für Zwischenspeicher-Schlüssel. Whisper wie bisher (vorhandene Ergebnisse bleiben gültig)."""
        return self.name if self.engine == "whisper" else f"{self.engine}:{self.name}"

    def recognizer(self):
        if self.r is None:
            self.r = ENGINES[self.engine](self.name)
        return self.r

    def release(self):
        if self.r is not None:
            self.r.release()
            self.r = None


_gpu = {}


def gpu_index():
    """Nummer der Grafikkarte für PyTorch (die mit dem meisten Speicher: so wird z. B. die eingebaute AMD-Grafik
    im Prozessor übergangen) oder None = Prozessor. DEVICE "cpu" erzwingt den Prozessor."""
    if DEVICE == "cpu":
        return None
    if "i" not in _gpu:
        _gpu["i"] = None
        try:
            import torch
            if torch.cuda.is_available() and torch.cuda.device_count():
                _gpu["i"] = max(range(torch.cuda.device_count()),
                                key=lambda k: torch.cuda.get_device_properties(k).total_memory)
        except Exception:
            _gpu["i"] = None
    if _gpu["i"] is not None:
        # Die "aktuelle" Grafikkarte gilt pro Thread: in jedem Arbeits-Thread neu setzen, sonst rechnen Pakete, die
        # nur "cuda" sagen (audio-separator), auf Karte 0 - bei AMD oft die eingebaute Grafik -> Absturz
        import torch
        if torch.cuda.current_device() != _gpu["i"]:
            torch.cuda.set_device(_gpu["i"])
    return _gpu["i"]


def torch_device():
    i = gpu_index()
    return f"cuda:{i}" if i is not None else "cpu"


def gpu_name():
    i = gpu_index()
    if i is None:
        return None
    import torch
    kind = "ROCm" if getattr(torch.version, "hip", None) else "CUDA"
    return f"{torch.cuda.get_device_name(i)} ({kind})"


def whisper_on_gpu():
    """Whisper (CTranslate2) kann nur Nvidia/CUDA, nicht AMD/ROCm."""
    if DEVICE == "cpu":
        return False
    try:
        import ctranslate2
        return ctranslate2.get_cuda_device_count() > 0
    except Exception:
        return False


def hardware_info():
    """Eine Zeile: worauf gerechnet wird (für das Protokoll)."""
    cpu = f"Prozessor ({os.cpu_count()} Threads)"
    try:
        g = gpu_name()
        if g:
            return (f"Grafikkarte {g} für Trennung, Klanganalyse und Qwen; Whisper auf "
                    + ("der Grafikkarte" if whisper_on_gpu() else cpu))
        if DEVICE == "gpu":
            return f"{cpu} - WARNUNG: Grafikkarte gewählt, aber in dieser Umgebung nicht nutzbar"
        return cpu
    except Exception:
        return cpu


def hallu_phrases():
    extra = set()
    try:
        if HALLU_FILE.exists():
            extra = {norm(l) for l in HALLU_FILE.read_text(encoding="utf-8-sig").splitlines() if norm(l)}
    except Exception:
        pass
    return HALLU | extra


def is_hallu(text, phrases=None):
    t = norm(text.replace(" ", ""))
    return bool(t) and (t in (phrases or hallu_phrases()) or t.startswith(HALLU_START) or "amaraorg" in t)


STATS = {"dropped": 0}


def listen(models, arr, lang, a, b, stage=None, vad=None):
    """Spracherkennung (Whisper oder Qwen) auf den Ausschnitt [a, b] Sekunden. Gibt Abschnitte mit Wortzeiten
    (absolut) zurück.
    lang None = Sprache erkennen (pro Abschnitt). Die erkannte Hauptsprache steht danach in listen.lang."""
    vad = VAD_FILTER if vad is None else vad
    rec = models.recognizer()
    it, listen.lang = rec.transcribe(arr[int(a * SR):int(b * SR)], lang, vad)
    segs, t0, shown = [], time.perf_counter(), 0.0
    for s in it:
        UI.check()
        if stage:
            frac = min(1.0, s.end / max(b - a, 1e-3))
            UI.progress(stage, frac)
            if s.end - shown >= 20 and frac > 0.02:
                shown = s.end
                left = (time.perf_counter() - t0) * (1 - frac) / frac
                log(f"    gehört bis {mmss(a + s.end)} von {mmss(b)}  (noch ca. {left:.0f} s)  "
                    f"\"{short(s.text, 70)}\"")
        conf = s.avg_logprob is not None
        if (conf and ((s.no_speech_prob or 0.0) > NO_SPEECH_MAX and s.avg_logprob < LOGPROB_MIN
                      or s.avg_logprob < LOGPROB_HARD)) or is_hallu(s.text) or not s.text.strip():
            STATS["dropped"] += 1
            continue
        ws = []
        for word, w0, w1, prob in s.words:
            if not word.strip():
                continue
            if ws and not word.startswith(" "):  # Wortstück ohne Leerzeichen gehört zum vorigen Wort ("ex" "-o")
                ws[-1][0] += word.strip()
                ws[-1][2] = a + w1
                ws[-1][3] = min(ws[-1][3], prob)
            else:
                ws.append([word.strip(), a + w0, a + w1, prob])
        ws = unloop([w for w in ws if norm(w[0])])
        if ws:
            segs.append(ws)
    listen.lang = getattr(rec, "lang", None) or listen.lang  # Qwen: erkannte Sprache erst nach dem Abhören bekannt
    return segs


def unloop(ws, env=None, loud=None):
    """Whisper-Endlosschleifen ("who are you" 60x in 10 s) auf eine mögliche Anzahl kürzen.
    Die genaue Lage legt später die Buchstaben-Ausrichtung fest."""
    i = 0
    while i < len(ws):
        best = None
        for n in (1, 2, 3, 4):
            k = 1
            while i + (k + 1) * n <= len(ws) and all(
                    norm(ws[i + k * n + t][0]) == norm(ws[i + t][0]) for t in range(n)):
                k += 1
            if k * n >= 8 and (best is None or k * n > best[0] * best[1]):
                best = (k, n)
        if best:
            k, n = best
            s, e = ws[i][1], ws[i + k * n - 1][2]
            if env is not None:  # nur über den wirklich gesungenen Teil verteilen
                v = (env[int(s * FPS):int(e * FPS)] > loud).nonzero()[0]
                if len(v):
                    e = min(e, s + (v[-1] + 20) / FPS)
            keep = max(2, min(k, round((e - s) / (0.45 * n))))  # gesungene Wiederholungen: ca. 0,45 s pro Wort
            if keep < k:
                step = (e - s) / (keep * n)
                rep = [[ws[i + t][0], s + (r * n + t) * step, s + (r * n + t + 1) * step, ws[i + t][3]]
                       for r in range(keep) for t in range(n)]
                ws = ws[:i] + rep + ws[i + k * n:]
                i += keep * n
                continue
        i += 1
    return ws


def split_gaps(segs, gap=2.0):
    """Abschnitte an langen Pausen zwischen zwei Wörtern teilen (Whisper fasst manchmal zwei Zeilen
    zusammen und verschluckt dabei, was dazwischen gesungen wird)."""
    out = []
    for ws in segs:
        cur = [ws[0]]
        for w in ws[1:]:
            if w[1] - cur[-1][1] > gap + (cur[-1][2] - cur[-1][1] if cur[-1][2] - cur[-1][1] < 1.2 else 1.2):
                out.append(cur)
                cur = []
            cur.append(w)
        out.append(cur)
    return out


def voiced_holes(env, segs):
    """Gesungene Abschnitte (mind. 1,5 s, Pausen bis 1 s zählen dazu), in denen Whisper nichts gehört hat."""
    on = env > loudness_floor(env)
    for ws in segs:  # Wort für Wort (Whisper verschluckt manchmal ganze Zeilen mitten in einem Abschnitt)
        for w in ws:
            on[int(w[1] * FPS):int(min(w[2], w[1] + 1.2) * FPS) + 1] = False
    holes, k = [], 0
    while k < len(on):
        if not on[k]:
            k += 1
            continue
        j, last = k, k
        while j < len(on) and j - last < 100:  # Pausen unter 1 s gehören dazu
            if on[j]:
                last = j
            j += 1
        if last - k >= 150 and on[k:last].sum() >= 100:
            holes.append((k / FPS, last / FPS))
        k = j
    return holes


def hear(models, audio_file, arr, lang, env, vad=None):
    """Whisper hört den Gesang ab. Ergebnis: Liste von Abschnitten, jeder eine Liste [Wort, Start, Ende, Sicherheit].
    lang None = automatisch; die erkannte Sprache steht danach in hear.lang."""
    CACHE.mkdir(parents=True, exist_ok=True)
    vad = VAD_FILTER if vad is None else vad
    opts = "|".join([getattr(models, "key", models.name), lang or "auto", "vad" if vad else "", "v12"]
                    + ([f"batch{WHISPER_BATCH}"] if WHISPER_BATCH and models.engine == "whisper" else []))
    f = CACHE / f"{file_key(audio_file, '|' + opts)}.json"
    STATS["dropped"] = 0
    hear.lang = lang
    if f.exists():
        log("  Spracherkennung aus Zwischenspeicher")
        data = json.loads(f.read_text(encoding="utf-8"))
        segs, hear.lang, STATS["dropped"] = data["segs"], data.get("lang") or lang, data.get("dropped", 0)
    else:
        t0 = time.perf_counter()
        total = len(arr) / SR
        log(f"  Spracherkennung (Song {mmss(total)} lang) ...")
        segs = split_gaps(listen(models, arr, lang, 0.0, total, stage="Gesang abhören", vad=vad))
        hear.lang = listen.lang
        if lang is None:
            log(f"  Erkannte Sprache: {hear.lang}")
        holes = []
        for a, b in voiced_holes(env, segs):  # lange Löcher in ~8-s-Stücken (Whisper hört dort zuverlässiger)
            n = max(1, round((b - a) / 8.0))
            holes += [(a + (b - a) * k / n, a + (b - a) * (k + 1) / n) for k in range(n)]
        more = 0
        for n, (a, b) in enumerate(holes, 1):
            UI.progress("Zweiter Durchgang", n / len(holes))
            got = listen(models, arr, lang, max(0.0, a - 0.5), min(total, b + 0.5), vad=vad)
            # nur was wirklich im Loch liegt (der Rand gehört zu schon erkannten Nachbarn)
            got = [x for x in ([w for w in ws if a - 0.15 <= w[1] <= b + 0.15] for ws in got) if x]
            # Doppeltes weglassen: steht meist schon (nur verrutscht) im ersten Durchgang
            near = lambda w: any(abs(v[1] - w[1]) < 0.4 or (norm(v[0]) == norm(w[0]) and abs(v[1] - w[1]) < 4.0)
                                 for s in segs for v in s)
            got = [ws for ws in got if sum(1 for w in ws if near(w)) < 0.5 * len(ws)]
            segs += split_gaps(got)
            more += len(got)
        if holes:
            log(f"  Zweiter Durchgang: {len(holes)} überhörte Stellen nochmal abgehört, {more} Zeilen gefunden")
        segs.sort(key=lambda ws: ws[0][1])
        f.write_text(json.dumps({"segs": segs, "lang": hear.lang, "dropped": STATS["dropped"]}), encoding="utf-8")
        tick("Spracherkennung", t0)
        rec = getattr(models, "r", None)
        if rec is not None:
            log(f"  Erkennung: {rec.label} auf {rec.device}, {TIMES.get('Spracherkennung', 0):.0f} s")
    loud, out, phrases = loudness_floor(env), [], hallu_phrases()
    for ws in segs:
        # Wörter mitten in Stille gibt es nicht (Whisper läuft in Schleifen gern über das Songende hinaus)
        ws = [w for w in unloop(ws, env, loud) if (env[max(0, int(w[1] * FPS) - 15):int(w[1] * FPS) + 30] > loud).any()]
        if not ws:
            continue
        if is_hallu("".join(w[0] for w in ws), phrases):
            STATS["dropped"] += 1
            continue
        a, b = int(ws[0][1] * FPS), max(int(ws[-1][2] * FPS), int(ws[0][1] * FPS) + 1)
        if (env[a:b] > loud).mean() < 0.2:
            STATS["dropped"] += 1
            continue  # Whisper "hört" etwas in Stille: erfunden
        out.append(ws)
    if STATS["dropped"]:
        log(f"  {STATS['dropped']} unsichere Segmente verworfen (Stille, Halluzination oder zu unsicher)")
    log(f"  Gehört: {len(out)} Abschnitte, {sum(len(ws) for ws in out)} Wörter")
    return out


def heard_lines(heard):
    """Text aus dem Gehörten: kurze Schnipsel zusammenfassen, sehr lange Abschnitte an Pausen/Satzzeichen teilen."""
    parts = []
    for ws in heard:
        todo = [ws]
        while todo:
            cur = todo.pop(0)
            if len(cur) <= 14:
                parts.append(cur)
                continue
            # bester Schnitt nahe der Mitte: große Pause oder Satzzeichen
            best, score = None, -1.0
            for k in range(4, len(cur) - 3):
                gap = cur[k][1] - cur[k - 1][2]
                sc = gap + (0.4 if re.search(r"[,.?!]$", cur[k - 1][0]) else 0) - 0.02 * abs(k - len(cur) / 2)
                if sc > score:
                    best, score = k, sc
            todo[:0] = [cur[:best], cur[best:]]
    lines, last = [], None
    for ws in parts:
        words = [w[0] for w in ws]
        if lines and ws[0][1] - last < 0.4 and (len(words) <= 3 or len(lines[-1]["words"]) <= 3) \
                and len(lines[-1]["words"]) + len(words) <= 10:
            lines[-1]["words"] += words
        else:
            lines.append({"agent": "v1", "words": words})
        last = ws[-1][2]
    return lines


# ---------- Songtext online (nur zum Korrigieren des Gehörten) ----------
ONLINE_CACHE_DAYS = 30


def http_json(url):
    """JSON aus dem Netz, 30 Tage zwischengespeichert (erneute Läufe brauchen keine Suche)."""
    import urllib.request
    f = CACHE / "online" / (hashlib.sha1(url.encode()).hexdigest()[:20] + ".json")
    if f.exists() and time.time() - f.stat().st_mtime < ONLINE_CACHE_DAYS * 86400:
        return json.loads(f.read_text(encoding="utf-8"))
    req = urllib.request.Request(url, headers={"User-Agent": "autosync-ttml/2.0"})
    with urllib.request.urlopen(req, timeout=15) as r:
        data = json.load(r)
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(data), encoding="utf-8")
    return data


def lrclib_candidates(title, artist, dur):
    """Mögliche Songtexte von LRCLIB (Schreibweisen des Titels, passende Länge)."""
    import urllib.parse
    lrclib_candidates.tried = lrclib_candidates.failed = 0
    seen, out = set(), []
    names = [title, re.sub(r"\s*[\(\[].*?[\)\]]", "", title).strip()] + re.findall(r"[\(\[]([^\)\]]+)[\)\]]", title)
    names = [n for n in dict.fromkeys(names) if n and not re.search(r"feat|prod|remix|version|session|edit", n, re.I)]
    first = re.split(r"\s*(?:,|&| x | feat\.?| ft\.?)\s*", artist, flags=re.I)[0] if artist else ""
    for n in names:
        qs = ([{"track_name": n, "artist_name": first}] if first else []) + [{"track_name": n}]
        for q in qs:
            try:
                lrclib_candidates.tried += 1
                for d in http_json("https://lrclib.net/api/search?" + urllib.parse.urlencode(q)):
                    if (d.get("plainLyrics") and d.get("id") not in seen
                            and (dur is None or abs((d.get("duration") or 0) - dur) <= 8)):
                        seen.add(d.get("id"))
                        out.append(d)
            except Exception as e:
                lrclib_candidates.failed += 1
                lrclib_candidates.error = type(e).__name__
    return out


def online_lyrics(p, heard, dur):
    """Songtext online suchen und nur nehmen, wenn er nachweislich zum Gehörten passt
    (mind. 30 % der Wörter genau so gehört; falscher Song mit gleichem Titel ~5-15 %)."""
    online_lyrics.warn = None
    title, artist = getattr(online_lyrics, "names", None) or get_tags(p)
    try:
        cands = lrclib_candidates(title, artist, dur)
    except Exception as e:
        log(f"  Online-Suche fehlgeschlagen ({type(e).__name__}), nutze nur das Gehörte")
        return None
    hw = [norm(w[0]) for s in heard for w in s]
    if not cands and lrclib_candidates.tried and lrclib_candidates.failed == lrclib_candidates.tried:
        log(f"  Online-Suche nicht erreichbar ({lrclib_candidates.error}: Zeitüberschreitung, Sperre oder kein Internet),"
            f" nutze nur das Gehörte")
        return None
    if not cands or len(hw) < 5:
        failed = getattr(lrclib_candidates, "failed", 0)
        log(f"  Online kein Songtext gefunden (LRCLIB, Suche nach \"{title}\" / \"{artist}\""
            + (f", {failed} von {lrclib_candidates.tried} Anfragen fehlgeschlagen" if failed else "") + ")")
        return None
    hv = set(hw)
    scored = []
    for d in cands:
        lw = [norm(w) for l in parse_lyrics(d["plainLyrics"]) for w in l["words"]]
        if lw:
            scored.append((len(set(lw) & hv) / len(set(lw)), d, lw))
    scored.sort(key=lambda x: -x[0])
    best, top = None, 0.0
    for _, d, lw in scored[:4]:
        pairs = align_words(lw, hw)
        frac = sum(1 for i, j in pairs.items() if lw[i] == hw[j]) / len(lw)
        if frac > top:
            best, top = d, frac
    if best is None or top < ONLINE_MIN:
        log(f"  Online-Songtext (LRCLIB) passt nicht zum Gesang (bester von {len(scored)} Treffern: {top:.0%} gleiche "
            f"Wörter, nötig {ONLINE_MIN:.0%}), nutze nur das Gehörte")
        return None
    src = f"LRCLIB (lrclib.net, Eintrag {best.get('id')}): {best.get('artistName')} - {best.get('trackName')}"
    online_lyrics.src, online_lyrics.match = src, top
    log(f"  Online-Songtext zum Korrigieren: {src}, {top:.0%} gleiche Wörter (bester von {len(scored)} Treffern)")
    online_lyrics.warn = None
    if top < ONLINE_WARN:
        online_lyrics.warn = (f"Online-Text passt nur zu {top:.0%} (unter {ONLINE_WARN:.0%}): evtl. andere Songversion, "
                              f"Text bitte prüfen ({src})")
        log(f"  WARNUNG: {online_lyrics.warn}")
    return best["plainLyrics"]


def main_words(words):
    """Hauptwörter einer Zeile (ohne Hintergrundgesang in Klammern)."""
    mi, _ = split_bg(words)
    return [words[k] for k in mi]


def merge_text(lyr, heard, env=None):
    """Das Gehörte bestimmt, WAS gesungen wird und WO. Der Songtext liefert die richtigen Wörter:
    - gehörte Zeile passt zu einer Textzeile -> Textzeile (richtige Schreibweise)
    - verhörte Stelle ("play play" statt "blade blade") oder Wiederholung, die im Text nur einmal steht
      -> ähnlich klingende Textzeile, in Text-Reihenfolge (die nächste freie nach der vorigen Zeile)
    - Textzeile nirgends gehört -> weglassen (gibt es in dieser Songversion nicht)
    - Gehörtes ohne passende Textzeile -> wie gehört"""
    import numpy as np
    hw = [w for s in heard for w in s]
    seg = [k for k, s in enumerate(heard) for _ in s]
    mains = [main_words(l["words"]) for l in lyr]
    # nur Hauptwörter zuordnen: leiser Hintergrundgesang ("(bloody, bloody)") gibt sonst falsche Anker
    flat = [(li, k) for li, mw in enumerate(mains) for k in range(len(mw))]
    pairs = align_words([norm(mains[li][k]) for li, k in flat], [norm(w[0]) for w in hw])
    got = {}
    for i, j in pairs.items():
        got.setdefault(flat[i][0], []).append(j)
    placed, used, spans, done = [], set(), [], set()  # placed: (Zeit, Textzeile, Zeitfenster)
    for li, l in enumerate(lyr):
        js = sorted(got.get(li, []))
        best, cur = [], []
        for j in js:  # zusammenhängende Treffer (Wörter aus einer anderen Wiederholung zählen nicht)
            if cur and hw[j][1] - hw[cur[-1]][1] > 3.0:
                cur = []
            cur.append(j)
            if len(cur) > len(best):
                best = list(cur)
        if len(best) >= max(1, 0.34 * len(mains[li])):
            placed.append((hw[best[0]][1], li, (hw[best[0]][1], hw[best[-1]][2])))
            used.update(range(best[0], best[-1] + 1))
            spans.append((hw[best[0]][1], hw[best[-1]][2]))
            done.add(li)
    # erkannte Zeilen müssen im Text und in der Zeit dieselbe Reihenfolge haben (Ausreißer = falscher Treffer)
    placed.sort()
    m = len(placed)
    size, prev = [1] * m, [-1] * m
    for i in range(m):
        for k in range(i):
            if placed[k][1] < placed[i][1] and size[k] + 1 > size[i]:
                size[i], prev[i] = size[k] + 1, k
    keep, i = set(), (max(range(m), key=lambda x: size[x]) if m else -1)
    while i >= 0:
        keep.add(i)
        i = prev[i]
    for i in range(m):
        if i not in keep:
            done.discard(placed[i][1])
            a, b = placed[i][2]
            used.difference_update(j for j in range(len(hw)) if a <= hw[j][1] <= b)
    placed = [x for i, x in enumerate(placed) if i in keep]
    spans = [x[2] for x in placed]
    # gleichlautende Zeilen (Refrain) immer der frühesten freien Kopie geben: sonst landet die erste gehörte
    # Refrainzeile z. B. bei der dritten Textzeile und für die ersten beiden ist kein Platz mehr
    prev_li = -1
    for i, (t, li, win) in enumerate(placed):
        twins = [x for x in range(prev_li + 1, li) if x not in done and sound_alike(mains[x], mains[li]) >= 0.8]
        if twins:
            done.discard(li)
            li = min(twins)
            done.add(li)
            placed[i] = (t, li, win)
        prev_li = li
    n_kept = len(placed)
    # übriges Gehörtes: zusammenhängende Stücke (Abschnittsgrenzen, Pausen > 0,8 s)
    chunks, cur = [], []
    for j, w in enumerate(hw):
        if j in used or (cur and (seg[j] != seg[cur[-1]] or w[1] - hw[cur[-1]][2] > 0.8)):
            if cur:
                chunks.append(cur)
            cur = []
        if j not in used:
            cur.append(j)
    if cur:
        chunks.append(cur)
    heard_only, fixed = [], 0
    for ch in chunks:
        t0, t1 = hw[ch[0]][1], hw[ch[-1]][2]
        inside = sum(max(0.0, min(t1, b) - max(t0, a)) for a, b in spans)
        if inside >= 0.6 * max(t1 - t0, 0.01):
            continue  # liegt großteils in einer schon übernommenen Zeile (nur anders verhört)
        pos = 0
        while len(ch) - pos >= 2:
            rest = ch[pos:]
            now = hw[rest[0]][1]
            # Nachbarn im Text: Zeile davor und danach (zeitlich), dazwischen liegen die passenden freien Zeilen
            prev_li = max((li for t, li, _ in placed if t <= now), default=-1)
            next_li = min((li for t, li, _ in placed if t > now and li > prev_li), default=len(lyr))
            # jede Textzeile mit genau so vielen gehörten Wörtern vergleichen, wie sie hat
            # (Whisper fasst oft zwei Refrainzeilen zu einem Abschnitt zusammen)
            score = []
            for li, mw in enumerate(mains):
                k = min(len(rest), max(2, len(mw)))
                score.append((sound_alike([hw[j][0] for j in rest[:k]], mw), li, k))
            inside = [x for x in score if prev_li < x[1] < next_li and x[1] not in done and x[0] >= 0.5]
            if inside:  # freie Zeile, die hier in der Text-Reihenfolge dran ist
                top = max(x[0] for x in inside)
                good = [x for x in inside if x[0] >= top - 0.15]
                # davor ungehört gesungene Zeit? Dann passen übersprungene Zeilen dort hinein (Lücke wird später gefüllt)
                pe = max((w[1] for t, li, w in placed if t <= now), default=0.0)
                gap = float((env[int(pe * FPS):int(now * FPS)] > loudness_floor(env)).sum()) / FPS if env is not None else 0.0
                fits = [x for x in good if 0.35 * sum(len(mains[s]) for s in range(prev_li + 1, x[1]) if s not in done)
                        <= gap + 0.3]
                _, li, k = max(fits, key=lambda x: x[1]) if fits else min(good, key=lambda x: x[1])
            else:  # Wiederholung (z. B. Refrain öfter gesungen als im Text): nur bei klarer Ähnlichkeit
                rep = [x for x in score if x[0] >= 0.75 and x[2] >= 0.7 * len(mains[x[1]])]
                if not rep:
                    break
                _, li, k = max(rep)
            part = rest[:k]
            win = (hw[part[0]][1], hw[part[-1]][2])
            if DEBUG:
                log(f'    DBG Stück {now:.1f}: prev {prev_li} next {next_li} -> Zeile {li} ({k} Wörter) inside={[(round(x[0],2),x[1]) for x in inside]}')
            placed.append((win[0], li, win))
            spans.append(win)
            if inside:
                done.add(li)  # eine Wiederholung blockiert die Textzeile nicht für später
            fixed += 1
            pos += k
        rest = ch[pos:]
        if len(rest) >= 3 and sum(hw[j][3] for j in rest) / len(rest) >= 0.7:
            win = (hw[rest[0]][1], hw[rest[-1]][2])
            prev_li = max((li for t, li, _ in placed if t <= win[0]), default=-1)
            next_li = min((li for t, li, _ in placed if t > win[0] and li > prev_li), default=len(lyr))
            near = any(a - 1.0 < win[1] and b + 1.0 > win[0] for a, b in spans)
            free_here = any(prev_li < li < next_li and li not in done for li in range(len(lyr)))
            if not near and not free_here:  # sonst ist es fast immer nur eine verhörte Textzeile
                heard_only.append((win[0], {"agent": "v1", "words": [hw[j][0] for j in rest], "hint": win}))
                spans.append(win)    # Textzeilen, die Whisper nicht gehört hat, die aber im Text zwischen zwei platzierten Zeilen stehen:
    # wird in der Lücke dazwischen gesungen und ist genug Platz, gehören sie dorthin (nicht gehört != nicht gesungen)
    filled, guessed, gapwin, maybe = 0, set(), {}, set()
    if env is not None:
        loud = loudness_floor(env)
        total = len(env) / FPS
        seq = sorted(placed)
        edges = [(-1, 0.0)] + [(li, win[1]) for _, li, win in seq]
        starts = [(li, win[0]) for _, li, win in seq] + [(len(lyr), total)]
        for (la, ta), (lb, tb) in zip(edges, starts):
            miss = [k for k in range(la + 1, lb) if k not in done]
            if DEBUG and miss:
                log(f'    DBG Lücke {ta:.1f}-{tb:.1f} Zeilen {la}->{lb} fehlen {miss}')
            if not miss or tb <= ta:
                continue
            v = np.flatnonzero(env[int(ta * FPS):int(tb * FPS)] > loud)
            need = 0.35 * sum(len(mains[k]) for k in miss)
            if len(v) / FPS < 0.5 * need:
                continue  # dort wird (fast) nicht gesungen
            # wenig/verstreuter Gesang: nur übernehmen, wenn die Ausrichtung die Wörter dort wirklich findet
            unsure = len(v) / FPS < need or len(v) < 0.4 * (tb - ta) * FPS and len(v) / FPS < 2 * need
            a0, b0 = ta + v[0] / FPS, ta + (v[-1] + 1) / FPS  # vom ersten bis zum letzten gesungenen Moment
            cnt = [len(mains[k]) for k in miss]
            t = a0
            for k, n in zip(miss, cnt):
                d = (b0 - a0) * n / sum(cnt)
                placed.append((t, k, (t, t + d)))
                guessed.add(k)
                gapwin[k] = (a0, b0)
                if unsure:
                    maybe.add(k)
                done.add(k)
                t += d
                filled += 1
    out = [(t, {"agent": lyr[li]["agent"], "singer": lyr[li].get("singer"), "words": list(lyr[li]["words"]),
                "hint": win, "guess": li in guessed,
                "gap": gapwin.get(li), "maybe": li in maybe}) for t, li, win in placed]
    log(f"  Text zusammengeführt: {n_kept} Zeilen erkannt, {fixed} verhörte Stellen/Wiederholungen ersetzt, "
        f"{filled - len(maybe)} nicht gehörte Zeilen in ihre Lücke gesetzt (+{len(maybe)} zu prüfen), "
        f"{len(heard_only)} Zeilen wie gehört, "
        f"{len(lyr) - len(done)} Textzeilen nicht gesungen (weggelassen)")
    return [l for _, l in sorted(out + heard_only, key=lambda x: x[0])]

def other_language(models, arr, lines, heard, lang, auto=False):
    """Textzeilen, die nicht gehört wurden (z. B. eine japanische Zeile in einem englischen Song): ihre Stelle mit
    automatischer Spracherkennung nochmal abhören. Passt das Gehörte zur Zeile, gilt sie als gehört.
    Nur für Zeilen in anderer Schrift (oder bei Sprache "Auto"): jedes Nachhören kostet einige Sekunden."""
    foreign = lambda l: any(c.isalpha() and not romanize(c, "en") for c in "".join(l["words"]))
    todo = [l for l in lines if l.get("guess") and (l.get("gap") or l.get("hint")) and (auto or foreign(l))]
    if not todo:
        return
    t0, found = time.perf_counter(), 0
    for l in todo:
        UI.check()
        a, b = l.get("gap") or l["hint"]
        got = [w for ws in listen(models, arr, None, max(0.0, a - 0.3), min(len(arr) / SR, b + 0.3), vad=False)
               for w in ws]
        if not got or (listen.lang or lang) == lang:
            continue
        said = "".join(norm(w[0]) for w in got)
        text = "".join(norm(w) for w in l["words"])
        if difflib.SequenceMatcher(None, said, text).ratio() < 0.45:
            continue
        l.update(guess=False, maybe=False, gap=None, hint=(got[0][1], got[-1][2]))
        heard.append(got)
        found += 1
        log(f"    {mmss(got[0][1])}: Zeile in anderer Sprache ({listen.lang}) erkannt: {' '.join(l['words'])[:50]}")
    if found:
        heard.sort(key=lambda ws: ws[0][1])
    log(f"  Nicht gehörte Zeilen in anderer Sprache nachgehört: {found} von {len(todo)} gefunden")
    tick("Nachhören (andere Sprache)", t0)


def phon(w):
    """Grobe Klangschrift: ähnliche Laute gleich (b/p, d/t, g/k, v/f, z/s), Vokale nur am Wortanfang."""
    w = norm(w)
    w = re.sub(r"ck|q", "k", w).replace("ph", "f")
    w = w.translate(str.maketrans("bdgvzcj", "ptkfsks"))
    w = w[:1] + re.sub(r"[aeiouyhw']", "", w[1:])
    return re.sub(r"(.)\1+", r"\1", w)


def sound_alike(a, b):
    """Ähnlichkeit zweier Wortfolgen 0..1, nach Schreibung oder Klang ("play play" ~ "blade blade")."""
    ta, tb = " ".join(norm(w) for w in a), " ".join(norm(w) for w in b)
    pa, pb = " ".join(phon(w) for w in a), " ".join(phon(w) for w in b)
    ca, cb = [phon(w)[:2] for w in a], [phon(w)[:2] for w in b]  # "play"/"blade"/"bloody" -> "pl"
    best = difflib.SequenceMatcher(None, ca, cb).ratio() * 0.9
    for x, y in ((ta, tb), (pa, pb)):
        m = difflib.SequenceMatcher(None, x, y)
        best = max(best, m.ratio())
        if min(len(x), len(y)) >= 10:  # eines steckt fast ganz im anderen (verhörte Stelle länger/kürzer)
            best = max(best, 0.9 * sum(b.size for b in m.get_matching_blocks()) / min(len(x), len(y)))
    return best

# ---------- Text und Gehörtes zuordnen ----------
def align_words(a, b):
    """Zwei Wortfolgen zuordnen (Needleman-Wunsch mit unscharfem Wortvergleich).
    Gibt {Index in a: Index in b} für alle ähnlichen Paare zurück."""
    n, m = len(a), len(b)
    cache = {}

    def sim(x, y):
        if x == y:
            return 1.0 if x else 0.0
        if x and y and (x == y * (len(x) // len(y)) or y == x * (len(y) // len(x))):
            return 0.9  # "Oh-oh" ist "Oh", "yeah-yeah" ist "yeah"
        if min(len(x), len(y)) <= 3:
            return 0.0  # kurze Wörter nur exakt ("me" ist nicht "my")
        k = (x, y)
        if k not in cache:
            r = difflib.SequenceMatcher(None, x, y).ratio()
            cache[k] = r if r >= 0.65 else 0.0
        return cache[k]

    ga, gb = -0.4, -0.3  # Textwort nicht gehört / gehörtes Wort nicht im Text (Ad-libs)
    w = m + 1
    back = bytearray((n + 1) * w)
    prev = [gb * j for j in range(w)]
    for j in range(1, w):
        back[j] = 2
    for i in range(1, n + 1):
        if i % 50 == 0:
            UI.check()
        cur = [prev[0] + ga] + [0.0] * m
        back[i * w] = 1
        ai = a[i - 1]
        for j in range(1, w):
            s = sim(ai, b[j - 1])
            d = prev[j - 1] + (2 * s - 0.6 if s >= 0.5 else -0.8)
            u = prev[j] + ga
            l = cur[j - 1] + gb
            if l >= d and l >= u:  # bei Gleichstand: Textwort dem früheren Vorkommen zuordnen
                cur[j], back[i * w + j] = l, 2
            elif d >= u:
                cur[j] = d
            else:
                cur[j], back[i * w + j] = u, 1
        prev = cur
    i, j, pairs = n, m, {}
    while i > 0 and j > 0:
        t = back[i * w + j]
        if t == 0:
            if sim(a[i - 1], b[j - 1]) >= 0.5:
                pairs[i - 1] = j - 1
            i, j = i - 1, j - 1
        elif t == 1:
            i -= 1
        else:
            j -= 1
    return pairs


def plan_lines(lines, heard, total):
    """Jeder Textzeile ein grobes Zeitfenster geben: "win" (Start, Ende), "hw" (Whisper-Zeit je Wort oder None).
    Der Text bleibt dabei genau so, wie er ist."""
    hw = [w for s in heard for w in s]
    flat = [(li, k) for li, l in enumerate(lines) for k in range(len(l["words"]))]
    pairs = align_words([norm(lines[li]["words"][k]) for li, k in flat], [norm(w[0]) for w in hw])
    for l in lines:
        l["hw"] = [None] * len(l["words"])
    for i, j in pairs.items():
        li, k = flat[i]
        lines[li]["hw"][k] = (hw[j][1], hw[j][2], hw[j][3])

    for l in lines:
        got = [(k, t) for k, t in enumerate(l["hw"]) if t]
        n = len(l["words"])
        # Treffer weit auseinander (Wort aus einer anderen Wiederholung): nur die größte Gruppe zählt.
        # Abstand über die Wortanfänge (Whisper zieht Wortenden manchmal über lange Pausen)
        groups = [[]]
        for g in got:
            if groups[-1] and g[1][0] - groups[-1][-1][1][0] > 3.0:
                groups.append([])
            groups[-1].append(g)
        got = max(groups, key=len)
        keep = {k for k, _ in got}
        l["hw"] = [t if k in keep else None for k, t in enumerate(l["hw"])]
        if got and len(got) >= max(1, 0.25 * n):
            (k0, t0), (k1, t1) = got[0], got[-1]
            l["win"] = [t0[0] - 0.25 * k0, min(t1[1], t1[0] + 1.0) + 0.25 * (n - 1 - k1)]
        else:
            l["win"] = None

    # Zeitfenster aus dem Zusammenführen: gilt, wenn die Wort-Zuordnung nichts oder etwas ganz anderes fand
    # (gleichlautende Refrainzeilen landen sonst leicht bei einer anderen Wiederholung)
    for l in lines:
        h = l.get("hint")
        if h and (not l["win"] or l["win"][0] > h[1] + 1.0 or l["win"][1] < h[0] - 1.0):
            l["win"] = list(h)
            l["hw"] = [t if t and h[0] - 1.0 <= t[0] <= h[1] + 1.0 else None for t in l["hw"]]
    # Reihenfolge muss stimmen
    last = -1.0
    for l in lines:
        if l["win"]:
            if l["win"][0] < last - 0.5:
                l["win"] = None
            else:
                last = l["win"][0]
    known = sum(1 for l in lines if l["win"])
    log(f"  Text dem Gesang zugeordnet: {known} von {len(lines)} Zeilen")

    # Zeilen ohne Treffer: zuerst gehörte, noch freie Abschnitte in ihrer Lücke nehmen (nur verhört,
    # z. B. "Blit blit" statt "blade blade"), sonst gleichmäßig zwischen die Nachbarn
    used = set(pairs.values())
    free, pos = [], 0
    for ws in heard:
        if sum(1 for j in range(pos, pos + len(ws)) if j in used) <= 0.2 * len(ws):
            free.append((ws[0][1], ws[-1][2]))
        pos += len(ws)
    i = 0
    while i < len(lines):
        if lines[i]["win"]:
            i += 1
            continue
        j = i
        while j < len(lines) and not lines[j]["win"]:
            j += 1
        lo = lines[i - 1]["win"][1] if i > 0 else 0.0
        hi = lines[j]["win"][0] if j < len(lines) else total
        gaps = [f for f in free if f[0] >= lo - 0.3 and f[1] <= hi + 0.3]
        if len(gaps) == j - i:  # genauso viele freie gehörte Abschnitte wie fehlende Zeilen
            for k, g in zip(range(i, j), gaps):
                lines[k]["win"] = list(g)
        else:
            cnt = [len(lines[k]["words"]) for k in range(i, j)]
            if i == 0:
                lo = max(0.0, hi - 0.45 * sum(cnt))
            if j == len(lines):
                hi = min(total, lo + 0.45 * sum(cnt))
            hi = max(hi, lo + 0.15 * sum(cnt))
            t = lo
            for k, c in zip(range(i, j), cnt):
                d = (hi - lo) * c / sum(cnt)
                lines[k]["win"] = [t, t + d]
                t += d
        i = j
    return lines


# ---------- Präzise Ausrichtung (wav2vec2 / MMS, CTC) ----------
_fa = {}


def fa_model():
    if "m" not in _fa:
        import torch
        from torchaudio.pipelines import MMS_FA
        log("  Lade Ausrichtungsmodell (beim ersten Mal ca. 1,2 GB Download) ...")
        dev = torch_device()
        _fa["m"] = (MMS_FA.get_model(with_star=True).to(dev).eval(), MMS_FA.get_dict(star="*"), dev)
    return _fa["m"]


def romanize(word, lang):
    """Wort -> Buchstaben, die das Modell kennt (a-z und Apostroph). Zahlen werden ausgeschrieben."""
    w = word.lower().replace("ß", "ss").replace("’", "'").replace("‘", "'").replace("`", "'")
    if any(c.isdigit() for c in w):
        try:
            from num2words import num2words
            w = re.sub(r"\d+", lambda m: num2words(int(m.group()), lang=lang), w)
        except Exception:
            pass
    w = unicodedata.normalize("NFKD", w)
    return "".join(c for c in w if c in CHARS)


def latin_ok(lines, lang):
    ws = [w for l in lines for w in l["words"]]
    bad = sum(1 for w in ws if not romanize(w, lang) and any(c.isalpha() for c in w))
    return bool(ws) and bad <= 0.2 * len(ws)


def emissions(arr, env):
    """Buchstaben-Wahrscheinlichkeiten pro 20 ms, in überlappenden 30-s-Stücken. Stille Stücke werden übersprungen."""
    import numpy as np
    import torch
    model, dic, dev = fa_model()
    wav = torch.from_numpy(np.asarray(arr, dtype=np.float32))
    n, ch, ctx = len(wav), 30 * SR, 2 * SR
    loud, out = loudness_floor(env), []
    starts = list(range(0, n, ch))
    with torch.inference_mode():
        for k, s in enumerate(starts):
            UI.check()
            UI.progress("Klanganalyse", k / len(starts))
            nf = (min(s + ch, n) - s) // HOP
            if not (env[s // (SR // FPS):(s + ch) // (SR // FPS)] > loud).any():
                blank = torch.full((nf, len(dic)), -20.0)
                blank[:, 0] = 0.0
                out.append(blank)
                continue
            a, b = max(0, s - ctx), min(n, s + ch + ctx)
            seg = wav[a:b]
            if len(seg) < SR:
                seg = torch.nn.functional.pad(seg, (0, SR - len(seg)))
            em, _ = model(seg[None].to(dev))
            f0 = (s - a) // HOP
            out.append(em[0].float().cpu()[f0:f0 + nf])
    return torch.cat(out)


def ctc_line(em, dic, words, lang, a, b):
    """Eine Zeile im Fenster [a, b] ausrichten. Gibt (Wortzeiten, Sicherheit) oder None zurück."""
    import torch
    import torchaudio.functional as F
    star = dic["*"]
    toks, idx = [star], []
    for w in words:
        i0 = len(toks)
        toks += [dic[c] for c in romanize(w, lang)]
        idx.append((i0, len(toks)))
    toks.append(star)
    if len(toks) <= 2:
        return None
    step = HOP / SR
    f0, f1 = max(0, int(a / step)), min(len(em), int(b / step) + 1)
    need = (len(toks) + sum(1 for x, y in zip(toks, toks[1:]) if x == y)) // UPS + 2
    if f1 - f0 < need:
        f1 = min(len(em), f0 + need)
        f0 = max(0, f1 - need)
    if f1 - f0 < need:
        return None
    e = em[f0:f1].repeat_interleave(UPS, dim=0)
    e[:, star] = STAR_COST
    ali, sc = F.forced_align(e[None], torch.tensor([toks], dtype=torch.int32), blank=0)
    spans = F.merge_tokens(ali[0], sc[0].exp())
    if len(spans) != len(toks):
        return None
    sec, base = step / UPS, f0 * step
    out, probs = [], []
    for w, (i0, i1) in zip(words, idx):
        if i1 > i0:
            out.append([w, base + spans[i0].start * sec, base + spans[i1 - 1].end * sec])
            probs += [spans[i].score for i in range(i0, i1)]
        else:
            out.append([w, None, None])
    fill_gaps(out)
    return out, (sum(probs) / len(probs) if probs else 0.0)


def ctc_block(em, dic, lines, lang, a, b, voiced=None):
    """Mehrere aufeinanderfolgende Zeilen gemeinsam im Fenster [a, b] ausrichten (zwischen den Zeilen darf
    Ungesungenes/Ad-libs liegen). So entscheidet der Klang, wo eine Zeile aufhört und die nächste beginnt,
    nicht die Grenze eines Whisper-Abschnitts. voiced: Lautstärke-Maske (10 ms) -> Gesang zwischen den
    Zeilen ist teurer als Stille. Gibt pro Zeile (Wortzeiten, Sicherheit) zurück oder None."""
    import torch
    import torchaudio.functional as F
    star = dic["*"]
    toks, idx = [star], []
    for words in lines:
        cur = []
        for w in words:
            i0 = len(toks)
            toks += [dic[c] for c in romanize(w, lang)]
            cur.append((i0, len(toks)))
        idx.append(cur)
        toks.append(star)
    step = HOP / SR
    f0, f1 = max(0, int(a / step)), min(len(em), int(b / step) + 1)
    need = (len(toks) + sum(1 for x, y in zip(toks, toks[1:]) if x == y)) // UPS + 2
    if f1 - f0 < need:
        return None
    e = em[f0:f1].repeat_interleave(UPS, dim=0)
    e[:, star] = STAR_COST
    if voiced is not None:
        k0 = f0 * UPS
        v = torch.from_numpy(voiced[k0:k0 + len(e)].astype("bool"))
        if len(v) == len(e):
            e[v, star] = STAR_VOICED
    ali, sc = F.forced_align(e[None], torch.tensor([toks], dtype=torch.int32), blank=0)
    spans = F.merge_tokens(ali[0], sc[0].exp())
    if len(spans) != len(toks):
        return None
    sec, base = step / UPS, f0 * step
    res = []
    for words, cur in zip(lines, idx):
        out, probs = [], []
        for w, (i0, i1) in zip(words, cur):
            if i1 > i0:
                out.append([w, base + spans[i0].start * sec, base + spans[i1 - 1].end * sec])
                probs += [spans[i].score for i in range(i0, i1)]
            else:
                out.append([w, None, None])
        if all(x[1] is None for x in out):
            return None
        fill_gaps(out)
        res.append((out, sum(probs) / len(probs) if probs else 0.0))
    return res


def fill_gaps(ws, lo=None, hi=None):
    """Wörter ohne Zeit (z. B. "&") gleichmäßig zwischen die Nachbarn legen."""
    i = 0
    while i < len(ws):
        if ws[i][1] is not None:
            i += 1
            continue
        j = i
        while j < len(ws) and ws[j][1] is None:
            j += 1
        a = ws[i - 1][2] if i > 0 else (lo if lo is not None else (ws[j][1] if j < len(ws) else 0.0) - 0.25 * (j - i))
        z = ws[j][1] if j < len(ws) else (hi if hi is not None else a + 0.25 * (j - i))
        step = max(z - a, 0.06 * (j - i)) / (j - i)
        for k in range(i, j):
            ws[k][1], ws[k][2] = a + step * (k - i), a + step * (k - i + 1)
        i = j


def squeezed(ws):
    """Wörter "fliegen" vorbei: viele unter 70 ms."""
    return len(ws) >= 2 and sum(1 for w in ws if w[2] - w[1] < 0.07) >= max(2, 0.4 * len(ws))


def has_run(words, k=3):
    ns = [norm(w) for w in words]
    run = 1
    for a, b in zip(ns, ns[1:]):
        run = run + 1 if a and a == b else 1
        if run >= k:
            return True
    return False


def syllables(w):
    return max(1, len(re.findall(r"[aeiouy]+", norm(w))))


class Aligner:
    """Richtet Zeilen aus: Buchstaben-Modell, sonst Whisper-Wortzeiten, sonst Silbenfluss."""

    def __init__(self, arr, lines, lang, clean):
        import numpy as np
        self.lang, self.clean = lang, clean
        self.env = vocal_env(arr)  # auch ohne Trennung: für Silbenfluss/Plausibilität (im Mix überall laut)
        self.loud = loudness_floor(self.env)
        self.total = len(arr) / SR
        self.use_ctc = latin_ok(lines, lang)
        self.em = self.dic = None
        self.on = onsets(arr, self.env) if clean and SNAP else None
        if self.use_ctc:
            t0 = time.perf_counter()
            _, self.dic, _ = fa_model()
            self.em = emissions(arr, self.env)
            if clean:
                e2 = np.pad(self.env, (0, 2 * len(self.em)))[:2 * len(self.em)].reshape(-1, 2).max(axis=1)
                self.em[np.flatnonzero(e2 <= self.loud), 1:self.dic["*"]] -= SILENT_PEN
            tick("Klanganalyse", t0)
        else:
            log("  Nicht-lateinische Schrift: nutze Whisper-Zeiten.")

    def snap(self, ws, wide=False):
        """Wortanfänge auf die Silben-Einsätze in der Gesangsspur legen (in Reihenfolge, jeder Einsatz höchstens
        einmal). Schnell wiederholte Wörter ("blade blade blade") dürfen weiter wandern: dort ist das
        Buchstaben-Modell am unsichersten."""
        import numpy as np
        if self.on is None or len(ws) == 0:
            return ws
        ts, ss = self.on
        lo, hi = np.searchsorted(ts, [ws[0][1] - 0.3, ws[-1][1] + 0.3])
        c, s = ts[lo:hi], ss[lo:hi]
        if not len(c):
            return ws
        ns = [norm(w[0]) for w in ws]
        tol = [SNAP_RUN if wide or (k > 0 and ns[k] == ns[k - 1]) or (k + 1 < len(ns) and ns[k] == ns[k + 1])
               else SNAP_TOL for k in range(len(ws))]
        n, m = len(ws), len(c)
        # DP: best[i][j] = bester Wert für die ersten i Wörter mit den ersten j Einsätzen
        NEG = -1e9
        best = np.full((n + 1, m + 1), NEG)
        best[0, :] = 0.0
        how = np.zeros((n + 1, m + 1), dtype=np.int8)  # 0 = Wort bleibt, 1 = Wort -> Einsatz j-1, 2 = Einsatz übrig
        for i in range(1, n + 1):
            b = ws[i - 1][1]
            for j in range(0, m + 1):
                v, h = best[i - 1, j], 0
                if j > 0:
                    if best[i, j - 1] > v:
                        v, h = best[i, j - 1], 2
                    d = abs(c[j - 1] - b)
                    if d <= tol[i - 1]:
                        g = best[i - 1, j - 1] + s[j - 1] - d / tol[i - 1] * 0.5
                        if g > v and s[j - 1] - d / tol[i - 1] * 0.5 > 0.05:
                            v, h = g, 1
                best[i, j], how[i, j] = v, h
        i, j, new = n, m, [None] * n
        while i > 0:
            h = how[i, j]
            if h == 1:
                new[i - 1] = float(c[j - 1])
                i, j = i - 1, j - 1
            elif h == 2:
                j -= 1
            else:
                i -= 1
        out = [list(w) for w in ws]
        for k, t in enumerate(new):
            if t is not None:
                out[k][1] = t
        for k in range(len(out)):  # Reihenfolge und Mindestlänge
            if k > 0 and out[k][1] < out[k - 1][1] + 0.05:
                out[k][1] = out[k - 1][1] + 0.05
            nxt = out[k + 1][1] if k + 1 < len(out) else None
            out[k][2] = max(out[k][2], out[k][1] + 0.05)
            if nxt is not None and new[k + 1] is not None:
                out[k][2] = min(out[k][2], new[k + 1])
        return out

    def voiced(self, t0, t1):
        a, b = int(t0 * FPS), max(int(t1 * FPS), int(t0 * FPS) + 1)
        seg = self.env[a:b]
        return float((seg > self.loud).mean()) if len(seg) else 0.0

    def broken(self, ws):
        """Offensichtlich falsch: mehrere Wörter hintereinander unter 70 ms, oder zwei Wörter durch
        eine Pause über 1,5 s getrennt (gehaltene Töne dazwischen sind in Ordnung)."""
        run = 0
        for x, y in zip(ws, ws[1:]):
            g = y[1] - x[1]
            run = run + 1 if g < 0.07 else 0
            if run >= 2 or (g > 1.5 and self.voiced(x[1], y[1]) < 0.6):
                return True
        return False

    def agrees(self, ws, hw):
        """Buchstaben-Ergebnis passt grob zu Whisper (auch wenn das Modell selbst unsicher ist)."""
        d = [abs(w[1] - t[0]) for w, t in zip(ws, hw) if t]
        return len(d) >= max(2, 0.5 * len(ws)) and sorted(d)[len(d) // 2] <= 0.35

    def sung(self, ws, soft=1.0):
        """Ohne Whisper-Anker: glaubwürdig, wenn (fast) jedes Wort dort beginnt, wo gesungen wird.
        soft < 1: auch leise gesprochene Stellen zählen."""
        hit = sum(1 for w in ws if (self.env[int(w[1] * FPS):int(w[1] * FPS) + 5] > soft * self.loud).any())
        return hit >= 0.9 * len(ws)

    def by_whisper(self, words, hw, win):
        if sum(1 for t in hw if t) < 0.6 * len(hw):
            return None
        sh = self.bias  # Whisper setzt Wortanfänge etwas anders als das Buchstaben-Modell: pro Song ausgeglichen
        ws = [[w, t[0] + sh, t[1] + sh] if t else [w, None, None] for w, t in zip(words, hw)]
        for k in range(1, len(ws)):  # Reihenfolge erzwingen
            if ws[k][1] is not None:
                p = max((x[1] for x in ws[:k] if x[1] is not None), default=None)
                if p is not None and ws[k][1] < p:
                    ws[k][1] = ws[k][2] = None
        fill_gaps(ws, win[0], win[1])
        return None if self.broken(ws) else ws

    def by_syllables(self, words, win):
        """Gleichmäßiger Silbenfluss über die gesungenen Stellen im Zeitfenster."""
        import numpy as np
        s, e = win
        a, z = int(s * FPS), max(int(e * FPS), int(s * FPS) + 2)
        v = np.arange(a, z)
        vv = v[v < len(self.env)]
        vv = vv[self.env[vv] > self.loud]
        if len(vv) and vv[0] <= a + 15:
            # beginnt im noch klingenden Rest der Vorzeile: bis zur ersten Pause überspringen,
            # wenn danach noch genug Gesang übrig bleibt
            cut = np.nonzero(np.diff(vv) > 15)[0]
            if len(cut) and len(vv) - cut[0] - 1 >= 0.5 * len(vv):
                vv = vv[cut[0] + 1:]
        if len(vv) >= 3 * len(words):
            v = vv
        wt = [syllables(w) for w in words]
        cum = np.concatenate([[0], np.cumsum(wt)]) / sum(wt) * (len(v) - 1)
        pos = [v[int(round(c))] / FPS for c in cum]
        return [[w, pos[k], max(pos[k + 1], pos[k] + 0.05)] for k, w in enumerate(words)]

    def part(self, words, hw, win, a, b):
        r = ctc_line(self.em, self.dic, words, self.lang, a, b) if self.use_ctc else None
        self.last_ctc = r[1] if r is not None else None  # Sicherheit des Buchstaben-Modells (für Diagnose)
        ok = r is not None and not self.broken(r[0])
        # Buchstaben-Modell (sicher oder zumindest plausibel), sonst Whisper-Wortzeiten, sonst Silbenfluss
        if ok and (r[1] >= 0.2 or self.agrees(r[0], hw) or (not any(hw) and self.sung(r[0]))):
            return r[0], "präzise"
        if any(hw) and not has_run(words):
            w = self.by_whisper(words, hw, win)
            if w:
                return w, "Whisper"
        return self.by_syllables(words, win), "Silbenfluss"

    def search_gaps(self, lines):
        """Nicht gehörte Textzeilen: gemeinsam im gesungenen Bereich ihrer Lücke suchen. Findet die Ausrichtung
        die Wörter dort (klingt wie gesungen), bekommt jede Zeile ihren Platz. Sonst: sichere Lücken gleichmäßig
        verteilt lassen, unsichere Zeilen weglassen (in dieser Songversion nicht gesungen)."""
        voiced = self.env > self.loud
        out, i, found, dropped = [], 0, 0, 0
        while i < len(lines):
            g = lines[i].get("gap")
            if not g:
                out.append(lines[i])
                i += 1
                continue
            j = i
            while j < len(lines) and lines[j].get("gap") == g:
                j += 1
            grp = lines[i:j]
            words = [[l["words"][k] for k in split_bg(l["words"])[0]] for l in grp]
            r = ctc_block(self.em, self.dic, words, self.lang, max(0.0, g[0] - 0.3), min(self.total, g[1] + 0.3),
                          voiced if self.clean else None)
            ok = r is not None and all(not self.broken(ws) and self.sung(ws, 0.3) and sc >= 0.05 for ws, sc in r)
            if DEBUG:
                log(f"    DBG Lücke {g[0]:.1f}-{g[1]:.1f}: " + (" | ".join(
                    f"{ws[0][1]:.1f} {' '.join(w[0] for w in ws)[:25]} br={self.broken(ws)} sung={self.sung(ws, 0.3)} sc={sc:.2f}"
                    for ws, sc in r) if r else "kein Ergebnis"))
            for l, rr in zip(grp, r or [None] * len(grp)):
                if ok:
                    ws = rr[0]
                    l["win"] = [ws[0][1], ws[-1][2]]
                    l["hw"] = [None] * len(l["words"])
                    l["gap_found"] = True
                    found += 1
                elif l.get("maybe"):
                    dropped += 1
                    continue
                out.append(l)
            i = j
        if found or dropped:
            log(f"  Nicht gehörte Zeilen: {found} per Klang gefunden, {dropped} dort nicht gesungen (weggelassen)")
        return out

    def joint(self, lines, mains):
        """Zweiter Durchgang: Zeilen, die ohne Pause aufeinander folgen, gemeinsam ausrichten. Die Grenze
        zwischen zwei Zeilen legt dann der Klang fest (bei Wiederholungen wie "I've had enough" x7 rutscht sonst
        leicht eine ganze Zeile auf die Nachbarzeile)."""
        voiced = self.env > self.loud
        blocks, cur = [], [0]
        for i in range(1, len(lines)):
            if mains[i][0][1] - mains[i - 1][-1][2] < JOINT_GAP and len(cur) < JOINT_MAX:
                cur.append(i)
            else:
                blocks.append(cur)
                cur = [i]
        blocks.append(cur)
        changed = 0
        for blk in blocks:
            UI.check()
            if len(blk) < 2:
                continue
            i0, i1 = blk[0], blk[-1]
            prev_end = mains[i0 - 1][-1][1] + 0.3 if i0 > 0 else 0.0
            nxt = mains[i1 + 1][0][1] if i1 + 1 < len(lines) else self.total
            a = max(mains[i0][0][1] - PAD, prev_end - 0.05, 0.0)
            b = min(nxt - 0.02, mains[i1][-1][2] + JOINT_TAIL, self.total)
            r = ctc_block(self.em, self.dic, [[w[0] for w in mains[i]] for i in blk], self.lang, a, b,
                          voiced if self.clean else None)
            if not r:
                continue
            for i, (ws, sc) in zip(blk, r):
                if self.broken(ws) or sc < 0.05 or squeezed(ws) and not squeezed(mains[i]):
                    continue
                if abs(ws[0][1] - mains[i][0][1]) > 0.3 and DEBUG:
                    log(f"    DBG gemeinsam: {mmss(mains[i][0][1])} -> {ws[0][1]:.2f} {' '.join(w[0] for w in ws)[:40]}")
                changed += abs(ws[0][1] - mains[i][0][1]) > 0.3
                lines[i]["joint"] = (sc, ws[0][1] - mains[i][0][1])  # (Sicherheit im Block, Verschiebung)
                mains[i] = ws
                if lines[i]["how"] != "präzise":
                    lines[i]["how"] = "präzise"
        if changed:
            log(f"  Gemeinsame Ausrichtung: {changed} Zeilen-Grenzen korrigiert")

    def measure_bias(self, lines):
        """Unterschied Whisper <-> Buchstaben-Modell bei sicher ausgerichteten Zeilen (Median, in s)."""
        import numpy as np
        d = []
        for l in lines:
            mi, _ = split_bg(l["words"])
            words, hw = [l["words"][k] for k in mi], [l["hw"][k] for k in mi]
            r = ctc_line(self.em, self.dic, words, self.lang, l["win"][0] - PAD, l["win"][1] + PAD)
            if r and r[1] >= 0.5:
                d += [w[1] - t[0] for w, t in zip(r[0], hw) if t and t[2] >= 0.8 and abs(w[1] - t[0]) < 1.0]
        return float(np.median(d)) if len(d) >= 10 else 0.0

    def run(self, lines):
        self.bias = self.measure_bias(lines) if self.use_ctc else 0.0
        stats = {"präzise": 0, "Whisper": 0, "Silbenfluss": 0}
        if self.use_ctc:
            lines = self.search_gaps(lines)
        prev_end = 0.0
        mains = []
        for i, l in enumerate(lines):
            UI.check()
            UI.progress("Wörter ausrichten", 0.7 * i / len(lines))
            s, e = l["win"]
            nxt = lines[i + 1]["win"][0] if i + 1 < len(lines) else self.total
            a = max(s - PAD, prev_end - 0.05, 0.0)
            b = min(max(e + PAD, a + 0.3), max(nxt + PAD, a + 0.3), self.total)
            mi, _ = split_bg(l["words"])
            words = [l["words"][k] for k in mi]
            res, how = self.part(words, [l["hw"][k] for k in mi], [s, e], a, b)
            mains.append(res)
            l["how"], l["ctc"], l["ctc_win"], l["mi"] = how, self.last_ctc, (a, b), mi
            stats[how] += 1
            # nächste Zeile erst nach dem Ende dieser (sonst "klaut" ihr erstes Wort den Nachklang)
            # (nur den Anfang des letzten Worts sperren: ein lang gehaltenes Wort darf die nächste Zeile nicht aufhalten)
            prev_end = max(prev_end, min(res[-1][2], res[-1][1] + 0.3))
        if self.use_ctc and JOINT:
            self.joint(lines, mains)
        for i, l in enumerate(lines):
            UI.progress("Wörter ausrichten", 0.7 + 0.3 * i / len(lines))
            res = mains[i] = self.snap(mains[i], wide=True) if l["how"] != "präzise" else mains[i]
            e = l["win"][1]
            nxt = mains[i + 1][0][1] if i + 1 < len(lines) else self.total
            mi, bi = split_bg(l["words"])
            words = [l["words"][k] for k in mi]
            l["bgw"] = []
            if bi:
                # Hintergrundgesang getrennt: ein Echo ("kill me" -> "(Kill me)") kommt nach den Hauptwörtern,
                # andere Ad-libs irgendwo in der Zeile; darf etwas in die nächste Zeile hineinragen
                bw = [l["words"][k] for k in bi]
                ms = {norm(w) for w in words}
                echo = sum(1 for w in bw if norm(w) in ms) >= 0.6 * len(bw)
                ba = res[-1][1] + 0.1 if echo else max(res[0][1] - 0.3, 0.0)
                bb = min(self.total, max(res[-1][2], e) + 1.5, nxt + 0.4)
                if bb - ba < 0.3:
                    bb = min(self.total, ba + 0.3 * len(bw) + 0.3)
                l["bgw"], bg_how = self.part(bw, [None] * len(bw), [ba, bb], ba, bb)
                # Zeiten des Hintergrundgesangs nur geschätzt: lieber als normalen Text in der Zeile ausgeben
                l["bg_unsure"] = bg_how != "präzise"
            l["words"] = res
        log("  Zeilen: " + ", ".join(f"{v} {k}" for k, v in stats.items())
            + f"  (Whisper-Versatz {self.bias * 1000:+.0f} ms)")
        env = self.env if self.clean else None
        shape_words(lines, env, self.loud)
        for l in lines:
            shape_bg(l["bgw"], env, self.loud)
        return lines


def split_bg(words):
    """Indizes der Haupt- und der Hintergrundwörter (in Klammern). Nur Klammern -> alles Hauptzeile."""
    main, bg, depth = [], [], 0
    for k, w in enumerate(words):
        depth += w.count("(")
        (bg if depth > 0 else main).append(k)
        depth = max(0, depth - w.count(")"))
    return (main, bg) if main and bg else (list(range(len(words))), [])


def sustain(env, e, lim, thr):
    """Ende eines Worts verlängern, solange die Gesangsspur weiterklingt."""
    t, lim = int(e * FPS), min(len(env), int(lim * FPS))
    while t < lim and env[t] > thr:
        t += 1
    return max(e, t / FPS)


def shape_words(lines, env, loud):
    """Wortenden setzen: gehaltene Töne über die Gesangslautstärke, kleine Lücken in der Zeile schließen."""
    flat = [(li, k) for li, l in enumerate(lines) for k in range(len(l["words"]))]
    for n, (li, k) in enumerate(flat):
        w = lines[li]["words"][k]
        b, e = w[1], w[2]
        if n + 1 < len(flat):
            nl, nk = flat[n + 1]
            nb, same = lines[nl]["words"][nk][1], nl == li
        else:
            nb, same = float("inf"), False
        cap = min(nb if same else nb - 0.02, e + 4.0)
        if env is not None:
            e = sustain(env, e, cap, loud * 1.5)
        elif not same:
            e = max(e, min(b + 0.6, cap))
        if same and nb - e < (0.25 if env is not None else 0.5):
            e = nb
        e = max(e, b + 0.08)
        if e > nb > b:
            e = nb
        w[2] = e


def shape_bg(ws, env, loud):
    """Wortenden im Hintergrundgesang: gehaltene Töne verlängern, nicht in das nächste Wort hinein."""
    for k, w in enumerate(ws):
        last = k + 1 == len(ws)
        nb = w[2] + 1.5 if last else ws[k + 1][1]
        e = sustain(env, w[2], nb, loud * 1.5) if env is not None else w[2]
        if not last and nb - e < 0.25:
            e = nb
        w[2] = max(e, w[1] + 0.1) if last else min(max(e, w[1] + 0.1), nb)


def finalize(lines, max_last=6.0):
    """Keine überlappenden Zeilen: jede Zeile endet spätestens, wenn die nächste beginnt.
    Hintergrundgesang darf bis 1,5 s in die nächste Zeile ragen."""
    for l in lines:
        if l.get("bg_unsure") and l.get("bgw"):  # unsicherer Hintergrundgesang -> normale Wörter der Zeile
            ws = sorted([tuple(w) for w in l["words"]] + [tuple(w) for w in l["bgw"]], key=lambda w: w[1])
            l["words"] = [(t, b, max(b + 0.02, min(e, ws[k + 1][1])) if k + 1 < len(ws) else e)
                          for k, (t, b, e) in enumerate(ws)]  # Wörter dürfen sich nicht überlappen
            l["bgw"], l["bg_unsure"] = [], False
    lines.sort(key=lambda l: l["words"][0][1])
    for i, l in enumerate(lines):
        ws = [tuple(w) for w in l["words"]]
        t, b, e = ws[-1]
        ws[-1] = (t, b, min(e, b + max_last))
        bg = [tuple(w) for w in l.get("bgw", [])]
        if i + 1 < len(lines):
            nb = lines[i + 1]["words"][0][1]
            if nb > ws[0][1] + 0.05:
                prev, new = ws[0][1], []
                for tok, b, e in ws:
                    b = max(prev, min(b, nb - 0.02))
                    e = max(b + 0.02, min(e, nb))
                    new.append((tok, b, e))
                    prev = b
                ws = new
            cap = nb + 1.5
            bg = [(t, min(b, cap - 0.1), max(min(b, cap - 0.1) + 0.05, min(e, cap))) for t, b, e in bg]
        l["words"], l["bgw"] = ws, bg
    # gequetschte Zeilen (Wörter "fliegen" vorbei) nach Silben über den verfügbaren Platz verteilen
    for i, l in enumerate(lines):
        ws = l["words"]
        if len(ws) < 2 or sum(1 for w in ws if w[2] - w[1] < 0.07) < max(2, 0.4 * len(ws)):
            continue
        s = ws[0][1]
        nb = lines[i + 1]["words"][0][1] if i + 1 < len(lines) else s + 0.4 * len(ws)
        e = min(nb - 0.02, s + 0.45 * len(ws))
        if e - s <= ws[-1][2] - s + 0.05:
            continue
        wt = [syllables(w[0]) for w in ws]
        t, new = s, []
        for (tok, _, _), k in zip(ws, wt):
            d = (e - s) * k / sum(wt)
            new.append((tok, t, t + d))
            t += d
        l["words"] = new


def report(lines):
    """Stellen nennen, die man sich anhören sollte (geschätzt statt gehört/genau ausgerichtet)."""
    check, rows = [], []
    for l in lines:
        why = ("nicht gehört, in Lücke gesetzt" if l.get("guess") else
               "nur grob (Silbenfluss)" if l.get("how") == "Silbenfluss" else
               "nach Whisper-Zeiten" if l.get("how") == "Whisper" else None)
        if why:
            text = " ".join(w[0] for w in l["words"])
            rows.append((l["words"][0][1], text, why))
            check.append(f"    {mmss(l['words'][0][1])}  {short(text, 48)}  ({why})")
    if check:
        log(f"  Bitte kurz prüfen ({len(check)} von {len(lines)} Zeilen unsicher):")
        for c in check[:15]:
            log(c)
        if len(check) > 15:
            log(f"    ... und {len(check) - 15} weitere")
    else:
        log(f"  Alle {len(lines)} Zeilen genau ausgerichtet.")
    return rows


def line_times(lines, heard):
    """Pro Zeile (Start, Ende) laut einer Engine: Textwörter den gehörten Wörtern zuordnen, größte zusammenhängende
    Gruppe (wie plan_lines). None = diese Engine hat die Zeile nicht gehört."""
    hw = [w for s_ in heard for w in s_]
    flat = [(li, k) for li, l in enumerate(lines) for k in range(len(l["words"]))]
    pairs = align_words([norm(lines[li]["words"][k][0]) for li, k in flat], [norm(w[0]) for w in hw])
    got = {}
    for i, j in pairs.items():
        got.setdefault(flat[i][0], []).append((flat[i][1], hw[j]))
    out = []
    for li, l in enumerate(lines):
        g, best, cur = sorted(got.get(li, [])), [], []
        for k, w in g:
            if cur and w[1] - cur[-1][1][1] > 3.0:
                cur = []
            cur.append((k, w))
            if len(cur) > len(best):
                best = list(cur)
        n = len(l["words"])
        out.append({k: w[1] for k, w in best} if len(best) >= max(1, 0.34 * n) else None)  # Wortindex -> Anfang
    return out


_cross = {}


# ---------- Gegenprobe im Hintergrund (schneller, gleiches Ergebnis) ----------
CROSS_PREFETCH = True  # die zweite Engine hört in einem eigenen Prozess mit, während die Haupt-Engine arbeitet
_PRE = {"p": None}


def cross_name(models):
    return "Qwen3-ASR 0.6B" if models.engine == "whisper" else "Whisper large-v3-turbo"


def start_cross_prefetch(models, audio, lang, vad):
    """Spracherkennung der Gegenprobe als eigener Prozess starten. Das Ergebnis landet im Zwischenspeicher; die
    Gegenprobe liest es später nur noch aus (Zeiten wie bisher, nur gleichzeitig statt nacheinander). Nur mit fester
    Sprache - bei "Auto" steht die Sprache erst nach der Haupt-Erkennung fest."""
    stop_cross_prefetch()
    if not CROSS_PREFETCH or not lang:
        return
    job = {"audio": str(audio), "other": cross_name(models), "lang": lang, "vad": bool(vad), "device": DEVICE,
           "batch": WHISPER_BATCH}
    try:
        env = dict(os.environ, PYTHONIOENCODING="utf-8")
        low = 0x00004000 if os.name == "nt" else 0  # BELOW_NORMAL_PRIORITY_CLASS
        _PRE["p"] = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "--cross-prefetch", json.dumps(job)],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL,
                                     creationflags=NO_WINDOW | low, env=env, cwd=str(Path(__file__).resolve().parent))
        _PRE["t"] = time.perf_counter()
        log(f"  Gegenprobe ({job['other']}) hört im Hintergrund schon mit")
    except Exception as e:
        _PRE["p"] = None
        log(f"  (Gegenprobe im Hintergrund nicht möglich: {e} - läuft danach wie gewohnt)")


def finish_cross_prefetch():
    """Auf die Gegenprobe im Hintergrund warten (abbrechbar)."""
    proc = _PRE.get("p")
    if proc is None:
        return
    if proc.poll() is None:
        log("  Warte auf die Gegenprobe im Hintergrund ...")
        while proc.poll() is None:
            if UI.cancel:
                stop_cross_prefetch()
                raise Cancelled()
            time.sleep(0.2)
    _PRE["p"] = None


def stop_cross_prefetch():
    proc = _PRE.get("p")
    _PRE["p"] = None
    if proc is not None and proc.poll() is None:
        try:
            proc.kill()
        except Exception:
            pass


def cross_prefetch_main(job):
    """Eigener Prozess: nur abhören und im Zwischenspeicher ablegen (gleiche Schlüssel wie in hear())."""
    global DEVICE, WHISPER_BATCH
    global WHISPER_THREADS
    DEVICE = job.get("device") or "auto"
    WHISPER_BATCH = int(job.get("batch") or 0)
    WHISPER_THREADS = max(4, (os.cpu_count() or 8) - 2)
    UI.log = staticmethod(lambda m: None)
    m = Models(job["other"])
    arr = load_arr(job["audio"])
    if arr is None:
        return 1
    hear(m, job["audio"], arr, job["lang"], vocal_env(arr), job["vad"])
    return 0


def release_cross():
    for m in _cross.values():
        m.release()
    _cross.clear()


def crosscheck(models, audio, arr, env, lang, vad, lines, heard):
    """Gegenprobe: die jeweils andere Engine (Whisper <-> Qwen3-ASR 0.6B) hört denselben Gesang. Liefert nur
    Hinweise für die Prüfliste, die TTML bleibt unverändert. Gibt (Zeilen-Hinweise, Anteil einig) zurück."""
    other = "Qwen3-ASR 0.6B" if models.engine == "whisper" else "Whisper large-v3-turbo"
    t0 = time.perf_counter()
    log(f"  Gegenprobe mit {other} ...")
    if other not in _cross:
        release_cross()
        _cross[other] = Models(other)
    try:
        heard2 = hear(_cross[other], audio, arr, lang, env, vad)
    except Cancelled:
        raise
    except Exception as e:
        log(f"  Gegenprobe nicht möglich ({type(e).__name__}: {e})")
        return [], None
    import numpy as np
    a, b = line_times(lines, heard), line_times(lines, heard2)
    diffs = [y[k] - x[k] for x, y in zip(a, b) if x and y for k in x if k in y]
    bias = float(np.median(diffs)) if diffs else 0.0  # feste Verschiebung zwischen den Engines
    notes, both, agree = [], 0, 0
    for l, x, y in zip(lines, a, b):
        t = l["words"][0][1]
        text = " ".join(w[0] for w in l["words"])
        common = [k for k in (x or {}) if k in (y or {})]
        if len(common) >= max(1, 0.34 * len(l["words"])):
            both += 1
            d = float(np.median([abs(y[k] - x[k] - bias) for k in common]))
            l["cross_ms"] = d * 1000
            if d > CROSS_TOL:
                notes.append((t, text, f"unsicher (Engines uneinig: Wortanfänge {d * 1000:.0f} ms auseinander)"))
            else:
                agree += 1
        elif bool(x) != bool(y):
            notes.append((t, text, f"nur {'die Haupt-Engine' if x else other} hat die Zeile gehört"))
    frac = agree / both if both else None
    log(f"  Gegenprobe: {agree} von {both} Zeilen einig (Grenze {CROSS_TOL * 1000:.0f} ms, Verschiebung zwischen "
        f"den Engines {bias * 1000:+.0f} ms herausgerechnet), "
        f"{sum(1 for n in notes if 'nur ' in n[2])} nur von einer Engine gehört ({time.perf_counter() - t0:.0f} s)")
    return notes, frac


def quality(lines, heard, rows, text_used, agree=None):
    """Qualitätswert 0-100 und seine Bausteine (siehe SCORE_WEIGHTS)."""
    parts = {}
    if text_used:  # Text aus Datei/Tag/online: wie viel davon wurde auch so gehört?
        hw = [norm(w[0]) for s_ in heard for w in s_]
        tw = [norm(w[0]) for l in lines for w in l["words"]]
        parts["text"] = len(align_words(tw, hw)) / max(len(tw), 1) if tw else 0.0
    parts["präzise"] = sum(1 for l in lines if l.get("how") == "präzise") / max(len(lines), 1)
    unsure = {round(r[0], 2) for r in rows}
    parts["sicher"] = 1.0 - min(1.0, len(unsure) / max(len(lines), 1))
    if agree is not None:
        parts["einig"] = agree
    w = sum(SCORE_WEIGHTS[k] for k in parts)
    score = round(100 * sum(SCORE_WEIGHTS[k] * v for k, v in parts.items()) / w) if w else 0
    return score, parts


def score_text(score, parts):
    names = {"text": "Text gehört", "präzise": "präzise ausgerichtet", "sicher": "ohne Prüfhinweis",
             "einig": "Engines einig"}
    return f"Qualität {score}/100 = " + " · ".join(f"{names[k]} {v:.0%}" for k, v in parts.items())


def track_check(orig_path, voc_path):
    """Spurprüfung: liegt die Gesangsspur zeitlich genau auf dem Original? Kreuzkorrelation der Wellenformen
    (16 kHz, 60 s mit Gesang, +-0,2 s) und Längenvergleich. Gibt (Versatz s, Längenunterschied s, Güte) zurück;
    Versatz > 0 = Gesangsspur liegt später als das Original (dann erscheint der Text zu spät)."""
    import numpy as np
    a, b = load_arr(str(orig_path)), load_arr(str(voc_path))
    if a is None or b is None or len(a) < 30 * SR:
        return None
    env = vocal_env(b)
    k0 = int(np.argmax(np.convolve(env, np.ones(60 * FPS), "valid"))) * (SR // FPS)  # lautester 60-s-Ausschnitt
    x, y = a[k0:k0 + 60 * SR], b[k0:k0 + 60 * SR]
    n = 1 << int(np.ceil(np.log2(len(x) + len(y))))
    c = np.fft.irfft(np.fft.rfft(y, n) * np.conj(np.fft.rfft(x, n)), n)
    m = int(0.2 * SR)
    lags = np.concatenate([c[-m:], c[:m + 1]])
    k = int(np.argmax(lags)) - m
    quality = float(lags.max() / (np.sqrt((x * x).sum() * (y * y).sum()) + 1e-9))
    return k / SR, (len(b) - len(a)) / SR, quality


def write_diagnose(out, lines, al):
    """<song>.diagnose.csv: eine Zeile pro Songzeile mit den Messwerten der Ausrichtung (ändert nichts)."""
    import csv
    import numpy as np
    ts = al.on[0] if getattr(al, "on", None) is not None else np.array([])
    f = out.with_suffix(".diagnose.csv")
    with open(f, "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(["Nr", "Start", "Ende", "Art", "Sicherheit", "Einsatz_Abstand_ms", "Whisper_Abstand_ms",
                    "Gesungen_Anteil", "Fenster_Abstand_ms", "Gemeinsam", "Gemeinsam_Verschiebung_ms",
                    "Gegenprobe_ms", "Zeilenanfang"])
        for n, l in enumerate(lines, 1):
            ws = l["words"]
            b0, e0 = ws[0][1], ws[-1][2]
            on = ""
            if len(ts):
                k = int(np.searchsorted(ts, b0))
                near = [t for t in (ts[k - 1] if k > 0 else None, ts[k] if k < len(ts) else None) if t is not None]
                t = min(near, key=lambda t: abs(t - b0)) if near else None
                if t is not None and abs(t - b0) <= DIAG_ONSET_SEARCH:
                    on = round((b0 - t) * 1000)
            wh = ""  # erstes Hauptwort mit Whisper-Zeit: endgültiger Anfang minus Whisper-Anfang
            mi, hwl = l.get("mi") or [], l.get("hw") or []
            if len(mi) == len(ws):
                for pos, k in enumerate(mi):
                    if k < len(hwl) and hwl[k]:
                        wh = round((ws[pos][1] - hwl[k][0]) * 1000)
                        break
            win = l.get("win")
            voiced = f"{al.voiced(*win):.2f}".replace(".", ",") if win else ""
            fwin = round((b0 - win[0]) * 1000) if win else ""
            j = l.get("joint")
            ctc = l.get("ctc") if not j else j[0]
            w.writerow([n, f"{b0:.3f}".replace(".", ","), f"{e0:.3f}".replace(".", ","), l.get("how", ""),
                        "" if ctc is None else f"{ctc:.3f}".replace(".", ","), on, wh, voiced, fwin,
                        "ja" if j else "nein", round(j[1] * 1000) if j else "",
                        "" if l.get("cross_ms") is None else round(l["cross_ms"]),
                        short(" ".join(w_[0] for w_ in ws), 30)])
    return f


def write_review(out, rows, total, warn=None, score=None):
    """<song>.review.txt neben der TTML: Qualitätswert und unsichere Zeilen zum Nachhören."""
    f = out.with_suffix(".review.txt")
    if not rows and not warn and not score:
        if f.exists():
            f.unlink()
        return None
    txt = [f"Unsichere Stellen in {out.name} ({len(rows)} von {total} Zeilen). Format: Zeit  Text  (Grund)", ""]
    if score:
        txt += [score_text(*score) + f"   (Gewichte: " + ", ".join(f"{k} {v:.2f}" for k, v in SCORE_WEIGHTS.items())
                + ")", ""]
    if warn:
        txt += [f"Hinweis: {warn}", ""]
    txt += [f"{mmss(t)}.{int(t * 10) % 10}  {text}  ({why})" for t, text, why in rows]
    f.write_text("\n".join(txt) + "\n", encoding="utf-8")
    return f


# ---------- TTML ----------
def to_ttml(lines, title, artist, offset=0.0):
    if offset:  # gewünschter Zeitversatz (z. B. wenn der Player etwas verzögert abspielt)
        sh = lambda ws: [(t, max(0.0, b + offset), max(0.0, e + offset)) for t, b, e in ws]
        lines = [dict(l, words=sh(l["words"]), bgw=sh(l.get("bgw", []))) for l in lines]
    allw = [w for l in lines for w in list(l["words"]) + list(l.get("bgw", []))]
    first, last = min(w[1] for w in allw), max(w[2] for w in allw)
    x = ('<?xml version="1.0" encoding="UTF-8"?>\n'
         '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" '
         'xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:amll="http://www.example.com/ns/amll">'
         '<head><metadata xmlns="">')
    # Sänger (ttm:agent): v1/v2 wie bisher; mit Sängerangaben im Text je Sänger eine Kennung mit Namen, v1000 = Gruppe
    agents = {"v1": None, "v2": None}
    for l in lines:
        if l.get("agent") and (l["agent"] not in agents or l.get("singer")):
            agents[l["agent"]] = agents.get(l["agent"]) or l.get("singer")
    for aid, name in agents.items():
        kind = "group" if aid == "v1000" else "person" if (aid == "v1" or name) else "other"
        x += (f'<ttm:agent type="{kind}" xml:id="{aid}"><ttm:name type="full">{esc(name)}</ttm:name></ttm:agent>'
              if name else f'<ttm:agent type="{kind}" xml:id="{aid}"/>')
    if title:
        x += f'<amll:meta key="musicName" value="{esc(title)}"/>'
    for a in re.split(r"\s*[,;]\s*", artist):
        if a:
            x += f'<amll:meta key="artists" value="{esc(a)}"/>'
    x += f'</metadata></head><body dur="{fmt(last)}"><div xmlns="" begin="{fmt(first)}" end="{fmt(last)}">\n'
    span = lambda ws: " ".join(f'<span begin="{fmt(b)}" end="{fmt(e)}">{esc(t)}</span>' for t, b, e in ws)
    for n, l in enumerate(lines, 1):
        # Wörter in Klammern = Hintergrundgesang (AMLL zeigt ihn als kleine Zeile darunter)
        main, bg = list(l["words"]), list(l.get("bgw", []))
        ws = main + bg
        x += (f'<p begin="{fmt(min(w[1] for w in ws))}" end="{fmt(max(w[2] for w in ws))}" '
              f'ttm:agent="{l["agent"]}" itunes:key="L{n}">')
        if bg:
            bgx = f'<span ttm:role="x-bg" begin="{fmt(bg[0][1])}" end="{fmt(bg[-1][2])}">' + span(bg) + "</span>"
            # AMLL-TTML-Spezifikation: Hintergrund vor dem Hauptgesang -> davor, sonst ans Ende der Zeile
            x += (bgx + " " + span(main)) if bg[0][1] < main[0][1] else (span(main) + " " + bgx)
        else:
            x += span(main)
        x += "</p>\n"
    return x + "</div></body></tt>\n"


# ---------- Ablauf ----------
def target_path(p, mode):
    """Wohin die TTML kommt. mode: overwrite / skip / rename (vorhandene Datei bleibt, neue heißt "Song (2).ttml")."""
    out = p.with_suffix(".ttml")
    if not out.exists() or mode == "overwrite":
        return out
    if mode == "skip":
        return None
    k = 2
    while (p.parent / f"{p.stem} ({k}).ttml").exists():
        k += 1
    return p.parent / f"{p.stem} ({k}).ttml"


ONLINE_HEAD = "# TTML Auto-Sync:"  # Kopfzeile in Song.online.txt (wird beim Lesen ignoriert)


def lrc_text(text):
    """LRC -> reiner Text: Zeitmarken [mm:ss.xx] und Kopf-Tags ([ar:...], [ti:...]) entfernen."""
    out = []
    for line in text.splitlines():
        if re.fullmatch(r"\s*\[[a-zA-Z]+:[^\]]*\]\s*", line):
            continue
        out.append(re.sub(r"\[\d+:\d+(?:[.:]\d+)?\]|<\d+:\d+(?:[.:]\d+)?>", "", line).strip())
    return "\n".join(out)


def find_text(p, args):
    """Fester Songtext (wird genau so übernommen, nie verändert). Reihenfolge: eingefügt, --lyrics,
    Song.txt, Song.lrc neben der Audiodatei. None = keiner (dann USLT-Tag, online oder nur Gehörtes)."""
    if getattr(args, "lyrics_text", None):
        return args.lyrics_text, "eingefügter Text"
    if getattr(args, "lyrics", None):
        return Path(args.lyrics).read_text(encoding="utf-8-sig"), "eigene Datei (--lyrics)"
    side = p.with_suffix(".txt")
    if side.exists():
        return side.read_text(encoding="utf-8-sig"), f"{side.name} (manuell)"
    lrc = p.with_suffix(".lrc")
    if lrc.exists():
        return lrc_text(lrc.read_text(encoding="utf-8-sig", errors="replace")), f"{lrc.name} (manuell, ohne Zeitmarken)"
    return None, None


def online_file(p):
    return p.with_name(p.stem + ".online.txt")


def read_online_file(p):
    """Song.online.txt lesen: (Text, geändert?) oder (None, False). Die Kopfzeile trägt die Prüfsumme des Texts;
    passt sie nicht mehr, hast du den Text korrigiert."""
    f = online_file(p)
    if not f.exists():
        return None, False
    raw = f.read_text(encoding="utf-8-sig", errors="replace")
    head = [l for l in raw.splitlines() if l.startswith(ONLINE_HEAD)]
    body = "\n".join(l for l in raw.splitlines() if not l.startswith(ONLINE_HEAD)).strip()
    m = re.search(r"Prüfsumme ([0-9a-f]{12})", head[0]) if head else None
    changed = not m or hashlib.sha1(body.encode("utf-8")).hexdigest()[:12] != m.group(1)
    return body, changed


def write_online_file(p, text, src):
    """Online gefundenen Text zum Prüfen/Korrigieren neben den Song legen (nie über eine geänderte Datei)."""
    f = online_file(p)
    if f.exists():
        return
    body = text.strip()
    head = (f"{ONLINE_HEAD} online gefunden bei {src} am {time.strftime('%Y-%m-%d')} | Prüfsumme "
            f"{hashlib.sha1(body.encode('utf-8')).hexdigest()[:12]} | Korrigieren erlaubt, oder als {p.stem}.txt "
            f"speichern (hat dann Vorrang)")
    try:
        f.write_text(head + "\n" + body + "\n", encoding="utf-8")
        log(f"  Online-Text gespeichert: {f.name} (zum Prüfen und Korrigieren)")
    except Exception as e:
        log(f"  Online-Text konnte nicht gespeichert werden ({e})")


def process(p, models, args):
    """Verarbeitet einen Song."""
    log(f"\n{p.name}")
    T = time.perf_counter()
    TIMES.clear()
    process.last = None
    out = target_path(p, getattr(args, "exists", "overwrite"))
    if out is None:
        log("  TTML gibt es schon: übersprungen")
        process.last = {"skipped": True}
        return None
    title, artist = get_tags(p)
    title = (getattr(args, "title", None) or title).strip()  # in der App korrigierbar
    artist = (getattr(args, "artist", None) or artist).strip()
    online_lyrics.names = (title, artist)
    online_lyrics.warn = None
    log(f"  Titel: {title}  |  Interpret: {artist or '(unbekannt)'}")
    text, source = find_text(p, args)
    lines = parse_lyrics(text) if text else []
    if text is not None and not lines:
        log(f"  FEHLER: Der Songtext ({source}) ist leer oder nicht lesbar. Übersprungen.")
        return None
    log(f"  Text aus {source} ({len(lines)} Zeilen, {sum(len(l['words']) for l in lines)} Wörter)" if lines
        else "  Kein fester Songtext: wird abgehört (und mit Songtext korrigiert, falls vorhanden)")

    audio, clean = str(p), False
    if getattr(args, "separate", True):
        t0 = time.perf_counter()
        name = getattr(args, "sep_model", None) or ("htdemucs_ft" if getattr(args, "best", False) else SEP_DEFAULT)
        UI.progress("Gesang trennen", 0)
        log(f"  Trenne Gesang vom Beat ({name}) ...")
        try:
            audio, clean = cached_vocals(p, name), True
            tick("Trennung", t0)
        except Cancelled:
            raise
        except Exception as e:
            log(f"  Trennung fehlgeschlagen ({e}), nutze Originaldatei.")
    arr = load_arr(audio)
    if arr is None:
        return None
    env = vocal_env(arr)

    UI.progress("Gesang abhören", 0)
    want = None if str(getattr(args, "lang", "en") or "auto").lower() == "auto" else args.lang
    if getattr(args, "crosscheck", False):
        start_cross_prefetch(models, audio, want, getattr(args, "vad", VAD_FILTER))
    heard = hear(models, audio, arr, want, env, getattr(args, "vad", VAD_FILTER))
    lang = hear.lang or want or "en"  # Hauptsprache (bei "Auto" die erkannte) für Zahlen/Schrift
    ref_used = False
    if not lines:
        # kein fester Text: im Song gespeicherter oder online gefundener Text korrigiert das Gehörte
        # Reihenfolge: Lyrics im ID3-Tag (USLT) > Song.online.txt (früher gefunden / von dir korrigiert) > online
        ref = embedded_lyrics(p)
        saved, changed = read_online_file(p) if not ref else (None, False)
        if ref:
            log("  Text aus den ID3-Tags (USLT) wird zum Korrigieren genutzt")
        elif saved:
            ref = saved
            log(f"  Text aus {online_file(p).name} " + ("(von dir geändert, keine Online-Suche)" if changed else
                                                        "(früher online gefunden, keine neue Suche)"))
        elif getattr(args, "online", True):
            online_lyrics.src = None
            ref = online_lyrics(p, heard, len(arr) / SR)
            if ref and online_lyrics.src:
                write_online_file(p, ref, online_lyrics.src)
        if not ref:
            log("  Kein Songtext gefunden: nur das Gehörte wird verwendet")
        ref_lines = parse_lyrics(ref) if ref else []
        lines = merge_text(ref_lines, heard, env) if ref_lines else heard_lines(heard)
        ref_used = bool(ref_lines)
        if not lines:
            log("  Nichts erkannt, übersprungen.")
            return None
        if not ref_lines:
            log(f"  Abgehörter Text: {len(lines)} Zeilen")

    # fertiges Ergebnis zwischengespeichert? (z. B. erneuter Lauf nur mit anderem Versatz: dauert Sekunden)
    rkey = result_key(audio, models, lang, args, clean, lines)
    diag = getattr(args, "diagnose", False)
    got = None if diag else load_result(rkey)  # Diagnose braucht die Messwerte der Ausrichtung: neu rechnen
    if got:
        lines, online_lyrics.warn = got
        log("  Ausrichtung aus Zwischenspeicher (nur Ausgabe neu)")
    else:
        if ref_used:
            other_language(models, arr, lines, heard, lang, auto=want is None)
        t0 = time.perf_counter()
        UI.progress("Wörter ausrichten", 0)
        lines = plan_lines(lines, heard, len(arr) / SR)
        al = Aligner(arr, lines, lang, clean)
        lines = al.run(lines)
        finalize(lines)
        tick("Ausrichtung", t0)
        save_result(rkey, lines, online_lyrics.warn)
    rows = report(lines)
    base_rows, agree = rows, None
    if getattr(args, "crosscheck", False):
        finish_cross_prefetch()
        notes, agree = crosscheck(models, audio, arr, env, lang, getattr(args, "vad", VAD_FILTER), lines, heard)
        have = {round(r[0], 2) for r in rows}
        extra = [n for n in notes if round(n[0], 2) not in have]
        for t_, text_, why_ in extra[:10]:
            log(f"    {mmss(t_)}  {short(text_, 48)}  ({why_})")
        rows = sorted(rows + extra, key=lambda r: r[0])
    score = quality(lines, heard, base_rows, ref_used or text is not None, agree)  # Gegenprobe zählt nur als "einig"
    log("  " + score_text(*score))
    if diag:
        log(f"  Diagnose: {write_diagnose(out, lines, al).name}")
        if clean:
            tc = track_check(p, audio)
            if tc:
                lag, dlen, corr = tc
                bad = abs(lag) > TRACK_LAG_WARN or abs(dlen) > TRACK_LEN_WARN
                where = ("später als" if lag > 0 else "früher als") if abs(lag) >= 0.0005 else "genau auf"
                log(f"  {'WARNUNG ' if bad else ''}Spurprüfung: Gesangsspur liegt {abs(lag) * 1000:.1f} ms {where} dem Original "
                    f"(Länge {dlen * 1000:+.1f} ms, Güte {corr:.2f})" + (" - der Text erscheint entsprechend verschoben"
                                                                        if abs(lag) > TRACK_LAG_WARN else ""))

    UI.check()
    x = to_ttml(lines, title, artist, getattr(args, "offset", 0.0))
    for problem in validate_ttml(x):
        log(f"  WARNUNG TTML-Prüfung: {problem}")
    tmp = out.with_name(out.name + ".part")  # erst ganz schreiben, dann umbenennen: Abbruch hinterlässt keine halbe Datei
    tmp.write_text(x, encoding="utf-8")
    os.replace(tmp, out)
    rv = write_review(out, rows, len(lines), online_lyrics.warn, score)
    if rv:
        log(f"  Prüfliste: {rv.name}")
    UI.progress("Fertig", 1)
    total = time.perf_counter() - T
    parts = [(k, TIMES[k]) for k in ("Trennung", "Spracherkennung", "Nachhören (andere Sprache)", "Klanganalyse",
                                      "Ausrichtung") if k in TIMES]
    if "Klanganalyse" in TIMES and "Ausrichtung" in TIMES:  # "Ausrichtung" enthält die Klanganalyse
        parts = [(k, v - TIMES["Klanganalyse"] if k == "Ausrichtung" else v) for k, v in parts]
    rest = total - sum(v for _, v in parts)
    log("  Zeiten: " + " · ".join(f"{k} {v:.0f} s" for k, v in parts) + f" · Sonstiges {max(0.0, rest):.0f} s"
        + f"  = gesamt {total:.0f} s")
    log(f"  Fertig: {out}")
    process.last = {"rows": len(rows), "lines": len(lines), "seconds": total, "score": score[0]}
    return out


RESULT_VERSION = "r3"  # erhöhen, wenn sich die Ausrichtung ändert (alte Ergebnisse gelten dann nicht mehr)


def result_key(audio, models, lang, args, clean, lines):
    body = json.dumps([[l.get("agent"), l["words"], l.get("hint"), l.get("guess"), l.get("gap"), l.get("maybe")]
                       for l in lines], default=str)
    extra = "|".join([getattr(models, "key", models.name), lang, str(getattr(args, "vad", VAD_FILTER)), str(clean),
                      RESULT_VERSION,
                      hashlib.sha1(body.encode()).hexdigest()])
    return file_key(audio, "|" + extra)


def load_result(key):
    f = CACHE / "ergebnis" / f"{key}.json"
    try:
        d = json.loads(f.read_text(encoding="utf-8"))
        return d["lines"], d.get("warn")
    except Exception:
        return None


def save_result(key, lines, warn):
    try:
        f = CACHE / "ergebnis" / f"{key}.json"
        f.parent.mkdir(parents=True, exist_ok=True)
        keep = [{k: l.get(k) for k in ("agent", "singer", "words", "bgw", "how", "guess", "bg_unsure")}
                for l in lines]
        f.write_text(json.dumps({"lines": keep, "warn": warn}), encoding="utf-8")
    except Exception:
        pass


def validate_ttml(x):
    """Fertige TTML prüfen: wohlgeformt, keine leeren Elemente, Zeiten steigend, Zeilen überlappen nicht."""
    import xml.etree.ElementTree as ET
    try:
        root = ET.fromstring(x)
    except ET.ParseError as e:
        return [f"kein gültiges XML ({e})"]
    sec = lambda t: int(t.split(":")[0]) * 60 + float(t.split(":")[1])
    ns, role = "{http://www.w3.org/ns/ttml}", "{http://www.w3.org/ns/ttml#metadata}role"
    probs, prev_end, n = [], -1.0, 0
    local = lambda e: e.tag.rsplit("}", 1)[-1]  # Zeilen stehen ohne Namensraum (<div xmlns="">)
    for p in (e for e in root.iter() if local(e) == "p"):
        n += 1
        main = [sp for sp in p if local(sp) == "span" and sp.get(role) != "x-bg"]
        if not main:
            probs.append(f"Zeile {n}: keine Wörter")
            continue
        last = -1.0
        for sp in main:
            b, e = sec(sp.get("begin")), sec(sp.get("end"))
            if not (sp.text or "").strip():
                probs.append(f"Zeile {n}: leeres Wort")
            if e < b:
                probs.append(f"Zeile {n}: Wort endet vor seinem Anfang ({sp.text})")
            if b < last - 1e-3:
                probs.append(f"Zeile {n}: Wörter nicht in Zeitreihenfolge ({sp.text})")
            last = b
        start = sec(main[0].get("begin"))
        if start < prev_end - 0.011:
            probs.append(f"Zeile {n} beginnt vor dem Ende der vorigen Zeile ({mmss(start)})")
        prev_end = sec(main[-1].get("end"))
    return probs[:10]


def collect(paths):
    files = []
    for s in paths:
        p = Path(s)
        if p.is_dir():
            files += sorted(f for f in p.rglob("*") if f.suffix.lower() in AUDIO)
        elif p.exists() and p.suffix.lower() in AUDIO:
            files.append(p)
        else:
            log(f"Übersprungen (kein Audio oder nicht gefunden): {s}")
    return files


def main():
    if len(sys.argv) >= 3 and sys.argv[1] == "--cross-prefetch":
        sys.exit(cross_prefetch_main(json.loads(sys.argv[2])))
    ap = argparse.ArgumentParser(description="Automatische Wort-für-Wort-TTML-Erstellung")
    ap.add_argument("paths", nargs="+", help="Audiodateien oder Ordner")
    ap.add_argument("--model", default="large-v3-turbo",
                    help="Spracherkennung: small / medium / large-v3-turbo (Standard) / large-v3")
    ap.add_argument("--lang", default="en", help="Sprache des Songs, z. B. en, de, oder auto (Standard: en)")
    ap.add_argument("--no-vad", dest="vad", action="store_false", help="Stille-Filter (Silero-VAD) vor Whisper aus")
    ap.add_argument("--diagnose", action="store_true",
                    help="Messwerte pro Zeile in <song>.diagnose.csv + Spurprüfung (ändert nichts am Ergebnis)")
    ap.add_argument("--gegenprobe", dest="crosscheck", action="store_true",
                    help="zweite Engine (Whisper <-> Qwen) als Kontrolle, nur Hinweise in der Prüfliste")
    ap.add_argument("--device", choices=["auto", "gpu", "cpu"], default="auto",
                    help="Rechnen auf: auto (Grafikkarte, wenn nutzbar), gpu oder cpu")
    ap.add_argument("--exists", choices=["overwrite", "skip", "rename"], default="overwrite",
                    help="vorhandene TTML: überschreiben (Standard), überspringen oder neue Datei daneben")
    ap.add_argument("--lyrics", help="Textdatei mit dem Songtext (nur für einen einzelnen Song)")
    ap.add_argument("--no-separate", dest="separate", action="store_false",
                    help="Gesang NICHT vorher vom Beat trennen (schneller, aber ungenauer)")
    ap.add_argument("--best", action="store_true", help="Beste Trennqualität (htdemucs_ft, ca. 4x langsamer)")
    ap.add_argument("--sep-model", dest="sep_model", choices=list(SEP_MODELS),
                    help="Trennmodell (Standard htdemucs_ft; überschreibt --best)")
    ap.add_argument("--offline", dest="online", action="store_false",
                    help="Songtext NICHT online suchen (nur Gehörtes bzw. gespeicherter Text)")
    ap.add_argument("--offset", type=float, default=0.0,
                    help="Alle Zeiten verschieben, in Sekunden (z. B. 0.15 = Text 150 ms später)")
    args = ap.parse_args()

    files = collect(args.paths)
    if not files:
        sys.exit("Keine Audiodateien gefunden.")
    global DEVICE
    DEVICE = args.device
    models = Models(args.model)
    log(f"Rechnet auf: {hardware_info()}  |  Erkennung: {args.model}")
    for f in files:
        try:
            process(f, models, args)
        except Exception as e:
            log(f"  Fehler bei {f.name}: {e}\n{traceback.format_exc()}")


if __name__ == "__main__":
    main()
