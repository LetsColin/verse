#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = ["faster-whisper", "mutagen", "demucs", "numpy", "torch<2.9", "torchaudio<2.9", "num2words", "qwen-asr", "audio-separator[cpu]", "audioread"]
# ///
"""Auto-Sync in Verse: Arbeitsprozess, den Verse (electron/autosync.cjs) startet.

Verbindung: lokale TCP-Verbindung zu Verse (127.0.0.1, Port und Schlüssel aus AUTOSYNC_PORT/AUTOSYNC_TOKEN).
Verse schickt Befehle als JSON-Zeilen, dieser Prozess antwortet und meldet Fortschritt als JSON-Zeilen.
Bewusst NICHT über stdin: unter Windows blockiert ein wartender Lesevorgang auf stdin andere Fäden, die beim
Laden von Bibliotheken (z. B. numpy) die Konsole abfragen. Alles, was Bibliotheken auf die Konsole schreiben,
landet als "text"-Meldung im Protokoll.
Der Prozess bleibt zwischen den Läufen bestehen: kein erneutes Laden von Python/PyTorch, und die Modelle bleiben
nach einem Lauf noch einige Minuten geladen (ein neuer Lauf startet dann sofort).

Entspricht der früheren Fensteroberfläche autosync_gui.py (gleiche Abläufe, Einstellungen und Dateien).
"""
import argparse
import json
import os
import socket
import sys
import threading
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATE = Path(os.environ.get("AUTOSYNC_STATE") or (HERE / "state"))
QUEUE = STATE / "queue_state.json"  # Fortschritt des Laufs (übersteht Abstürze)
LOGS = STATE / "logs"

# ---------- Meldungen an Verse ----------
_sock = socket.create_connection(("127.0.0.1", int(os.environ.get("AUTOSYNC_PORT") or 0)))
_sock.sendall((os.environ.get("AUTOSYNC_TOKEN", "") + "\n").encode("utf-8"))
_send_lock = threading.Lock()


def send(obj):
    line = json.dumps(obj, ensure_ascii=False, default=str) + "\n"
    with _send_lock:
        try:
            _sock.sendall(line.encode("utf-8"))
        except OSError:
            os._exit(0)  # Verse ist weg


def to_logfile(s):
    """Jede Sitzung auch als Datei: logs/JJJJ-MM-TT.log."""
    try:
        LOGS.mkdir(parents=True, exist_ok=True)
        with open(LOGS / f"{time.strftime('%Y-%m-%d')}.log", "a", encoding="utf-8") as f:
            f.write(s.replace("\r", "\n"))
    except Exception:
        pass


def text(s):
    if s:
        to_logfile(s)
        send({"t": "text", "s": s})


class Writer:
    """Fängt alle Ausgaben ab (auch von Bibliotheken) und schickt sie ins Protokoll."""

    def write(self, s):
        text(s)

    def flush(self):
        pass

    def isatty(self):
        return False


sys.stdout = sys.stderr = Writer()

sys.path.insert(0, str(HERE))
import autosync  # noqa: E402
import gpu_setup  # noqa: E402

# Schritte eines Songs und ihr Anteil am Song-Fortschritt (wie in der früheren Oberfläche)
STAGES = {"Gesang trennen": (0.00, 0.30), "Gesang abhören": (0.30, 0.66), "Zweiter Durchgang": (0.66, 0.72),
          "Klanganalyse": (0.72, 0.88), "Wörter ausrichten": (0.88, 0.99), "Fertig": (1.0, 1.0)}
LANGS = {"Auto": "auto", "Englisch (en)": "en", "Deutsch (de)": "de", "Spanisch (es)": "es", "Französisch (fr)": "fr",
         "Italienisch (it)": "it", "Portugiesisch (pt)": "pt", "Niederländisch (nl)": "nl", "Polnisch (pl)": "pl",
         "Türkisch (tr)": "tr", "Russisch (ru)": "ru", "Japanisch (ja)": "ja", "Koreanisch (ko)": "ko",
         "Chinesisch (zh)": "zh", "Arabisch (ar)": "ar", "Hindi (hi)": "hi"}
DEFAULT_MODEL = "Whisper large-v3-turbo"

_last_prog = {"stage": None, "t": 0.0}


def progress(stage, frac):
    """Fortschritt an Verse (höchstens ~12-mal pro Sekunde, Schrittwechsel und Ende immer)."""
    now = time.monotonic()
    if stage == _last_prog["stage"] and frac < 1 and now - _last_prog["t"] < 0.08:
        return
    _last_prog.update(stage=stage, t=now)
    send({"t": "prog", "stage": stage, "frac": max(0.0, min(1.0, float(frac)))})


autosync.UI.log = staticmethod(lambda m: text(m + "\n"))
autosync.UI.progress = staticmethod(progress)

# PyTorch & Co. einmal vorab laden: gleichzeitiges erstes Importieren aus mehreren Fäden kann hängen bleiben
_warm = threading.Event()
_heavy = threading.Lock()  # Befehle, die PyTorch/Grafikkarte anfassen, nacheinander


def warmup():
    for mod in ("numpy", "mutagen", "av", "torch"):
        try:
            __import__(mod)
        except Exception:
            pass
    _warm.set()
    send({"t": "warm"})


models = {}
job = {"thread": None, "running": False, "file": None}
idle = {"timer": None, "minutes": 5}


# ---------- Modelle ----------
def get_models(name):
    """Erkennung für die Auswahl; andere geladene Erkennungs-Modelle vorher entladen (Speicher)."""
    for k in [k for k in models if k != name]:
        models.pop(k).release()
    if name not in models:
        models[name] = autosync.Models(name)
    return models[name]


def release_all():
    """Alle Modelle entladen (Erkennung und Trennung) und Grafikspeicher freigeben."""
    for k in list(models):
        try:
            models.pop(k).release()
        except Exception:
            pass
    try:
        autosync.release_separators()
        autosync.release_cross()
    except Exception:
        pass


def cancel_idle():
    t = idle.get("timer")
    if t:
        t.cancel()
    idle["timer"] = None


def schedule_release():
    """Nach dem Lauf: Modelle noch eine Weile geladen lassen (ein neuer Lauf startet dann sofort)."""
    cancel_idle()
    minutes = float(idle.get("minutes") or 0)
    if minutes <= 0:
        release_all()
        send({"t": "models", "loaded": False})
        return

    def go():
        if not job["running"]:
            release_all()
            send({"t": "models", "loaded": False})
    idle["timer"] = threading.Timer(minutes * 60, go)
    idle["timer"].daemon = True
    idle["timer"].start()
    send({"t": "models", "loaded": True, "minutes": minutes})


# ---------- Warteschlange, die Abstürze übersteht ----------
qlock = threading.Lock()


def queue_load():
    try:
        d = json.loads(QUEUE.read_text(encoding="utf-8"))
        if isinstance(d, dict) and isinstance(d.get("songs"), list):
            return d
    except Exception:
        pass
    return None


def queue_save(d):
    """Atomar schreiben: erst temporäre Datei, dann umbenennen."""
    with qlock:
        try:
            STATE.mkdir(parents=True, exist_ok=True)
            tmp = QUEUE.with_name(QUEUE.name + ".tmp")
            tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
            os.replace(tmp, QUEUE)
        except Exception:
            pass


def queue_set(d, f, status, info=""):
    for s_ in d["songs"]:
        if s_["datei"] == f:
            s_["status"], s_["info"] = status, info
    d["zeit"] = time.strftime("%Y-%m-%d %H:%M:%S")
    queue_save(d)


def queue_open(d):
    return [s_["datei"] for s_ in d["songs"] if s_.get("status") in ("offen", "läuft")]


def queue_end(d):
    if not queue_open(d):
        try:
            QUEUE.unlink()
        except Exception:
            pass


def cleanup(f):
    """Nach Abbruch: halbfertige Ausgabedateien des Songs entfernen."""
    if not f:
        return
    for part in Path(f).parent.glob(Path(f).stem + "*.ttml.part"):
        try:
            part.unlink()
        except Exception:
            pass


def durations(todo):
    out = []
    for f in todo:
        try:
            import mutagen
            out.append(float(mutagen.File(f).info.length) or 180.0)
        except Exception:
            out.append(180.0)
    return out


# ---------- Ein Lauf ----------
def work(todo, cfg, text_, overrides, exists, qd):
    stamp = lambda: time.strftime("%H:%M:%S")
    _warm.wait()
    name = cfg.get("model") or DEFAULT_MODEL
    lang = LANGS.get(cfg.get("lang"), cfg.get("lang") or "en")
    fallback = bool(cfg.get("fallback"))
    results = []
    autosync.UI.cancel = False
    autosync.DEVICE = cfg.get("device") or "auto"
    autosync.WHISPER_BATCH = 8 if cfg.get("whisper_batch") else 0
    autosync.CROSS_PREFETCH = bool(cfg.get("cross_parallel", True))
    autosync.ROFORMER_OVERLAP = 2 if cfg.get("sep_fast") else None
    try:
        engine, model = autosync.RECOGNIZERS.get(name, ("whisper", name))
        print(f"[{stamp()}] Rechnet auf: {autosync.hardware_info()}  |  Erkennung: {name} "
              f"(Engine {engine}, Modell {model})  |  Zwischenspeicher: {autosync.CACHE}")
        send({"t": "weights", "w": durations(todo)})
        if text_ and len(todo) > 1:
            print("Hinweis: Der eingefügte Text wird bei mehreren Songs ignoriert.")
        for n, f in enumerate(todo, 1):
            job["file"] = f
            send({"t": "song", "n": n, "total": len(todo), "name": Path(f).name, "file": f})
            print(f"[{stamp()}] Song {n} von {len(todo)}")
            queue_set(qd, f, "läuft")
            t_over, a_over = (overrides.get(f) or [None, None])[:2]
            a = argparse.Namespace(lyrics=None, lyrics_text=text_ if len(todo) == 1 else None, title=t_over or None,
                                   artist=a_over or None, separate=bool(cfg.get("separate", True)),
                                   sep_model=cfg.get("sep_model") or autosync.SEP_DEFAULT, lang=lang,
                                   offset=float(cfg.get("offset") or 0) / 1000, online=bool(cfg.get("online", True)),
                                   vad=bool(cfg.get("vad", autosync.VAD_FILTER)), exists=exists,
                                   crosscheck=bool(cfg.get("crosscheck")), diagnose=bool(cfg.get("diagnose")))
            t0 = time.time()
            try:
                try:
                    out = autosync.process(Path(f), get_models(name), a)
                except (autosync.Cancelled, KeyboardInterrupt):
                    raise
                except Exception as e:
                    if engine != "qwen" or not fallback:
                        raise
                    autosync.stop_cross_prefetch()
                    print(f"  FEHLER in der Qwen-Engine: {e}\n  Wiederhole mit Whisper large-v3-turbo ...")
                    out = autosync.process(Path(f), get_models(DEFAULT_MODEL), a)
                info = getattr(autosync.process, "last", None) or {}
                if out:
                    results.append([f, "fertig", info.get("rows", 0), time.time() - t0, info.get("score")])
                    send({"t": "done", "file": f, "ttml": str(out), "score": info.get("score"),
                          "rows": info.get("rows", 0), "seconds": time.time() - t0})
                    send({"t": "out", "dir": str(Path(out).parent)})
                else:
                    results.append([f, "übersprungen" if info.get("skipped") else "nichts erkannt", 0,
                                    time.time() - t0, None])
                queue_set(qd, f, "fertig" if out or info.get("skipped") else "fehlgeschlagen", results[-1][1])
            except autosync.Cancelled:
                results.append([f, "abgebrochen", 0, time.time() - t0, None])
                queue_set(qd, f, "offen")  # abgebrochener Song bleibt offen
                raise
            except Exception as e:
                results.append([f, "Fehler", 0, time.time() - t0, None])
                queue_set(qd, f, "fehlgeschlagen", str(e)[:200])
                print(f"  Fehler bei {Path(f).name}: {e}\n{traceback.format_exc()}")
            finally:
                autosync.stop_cross_prefetch()
        done = sum(1 for r in results if r[1] == "fertig")
        print(f"\n[{stamp()}] Alles fertig: {done} von {len(todo)} Songs erstellt.")
    except autosync.Cancelled:
        cleanup(job.get("file"))
        print(f"\n[{stamp()}] Abgebrochen.")
    except Exception as e:
        print(f"Fehler: {e}\n{traceback.format_exc()}")
    finally:
        autosync.stop_cross_prefetch()
        job["running"] = False
        job["file"] = None
        queue_end(qd)
        schedule_release()
        send({"t": "end", "results": results, "total": len(todo), "cancelled": bool(autosync.UI.cancel)})


def start(msg):
    if job["running"]:
        raise RuntimeError("Es läuft schon ein Durchgang")
    todo = [str(f) for f in msg.get("todo") or []]
    if not todo:
        raise RuntimeError("Keine Songs ausgewählt")
    cfg = msg.get("settings") or {}
    idle["minutes"] = float(cfg.get("keep_minutes", 5) or 0)
    exists = msg.get("exists") or "overwrite"
    text_ = (msg.get("text") or "").strip()
    qd = msg.get("queue")
    if not qd:  # neuer Lauf: Zustandsdatei mit allen Songs und Einstellungen
        qd = {"zeit": time.strftime("%Y-%m-%d %H:%M:%S"), "einstellungen": cfg, "text": text_, "vorhanden": exists,
              "overrides": msg.get("overrides") or {},
              "songs": [{"datei": f, "status": "offen", "info": ""} for f in todo]}
    else:
        for s_ in qd["songs"]:
            if s_.get("status") == "läuft":
                s_["status"] = "offen"
        for f in todo:
            cleanup(f)
    queue_save(qd)
    cancel_idle()
    job["running"] = True
    job["thread"] = threading.Thread(target=work, daemon=True,
                                     args=(todo, cfg, text_, msg.get("overrides") or {}, exists, qd))
    job["thread"].start()
    return True


# ---------- Vorhören (unsichere Zeilen im Protokoll) ----------
def snippet(path, t, length=10.0):
    """Ausschnitt ab 1 s vor t als WAV (Verse spielt ihn ab)."""
    import av
    import tempfile
    import wave
    import numpy as np
    start = max(0.0, float(t) - 1.0)
    out = Path(tempfile.gettempdir()) / f"verse_autosync_vorhoeren_{int(time.time() * 1000) % 100000}.wav"
    with av.open(str(path)) as c:
        c.seek(int(start * 1_000_000))
        rs = av.AudioResampler(format="s16", layout="stereo", rate=44100)
        parts, got = [], 0
        for fr in c.decode(audio=0):
            if fr.time is not None and fr.time + fr.samples / fr.sample_rate < start:
                continue
            for x in rs.resample(fr):
                a = x.to_ndarray().reshape(-1, 2)
                parts.append(a)
                got += len(a)
            if got >= length * 44100:
                break
    data = np.concatenate(parts)[:int(length * 44100)]
    with wave.open(str(out), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(44100)
        w.writeframes(data.astype(np.int16).tobytes())
    return str(out)


# ---------- Grafikkarte ----------
def gpu_status(device="auto"):
    in_env = gpu_setup.running_in_gpu_env()
    name = None
    if in_env and device != "cpu":
        old = autosync.DEVICE
        if not job["running"]:
            autosync.DEVICE = device
        try:
            name = autosync.gpu_name()
        except Exception as e:
            text(f"  (Grafikkarte nicht ansprechbar: {e})\n")
            name = None
        if not job["running"]:
            autosync.DEVICE = old
    return {"inGpuEnv": in_env, "ready": gpu_setup.python_exe() is not None, "name": name}


def gpu_setup_run():
    def run():
        ok, msg = gpu_setup.install(log=lambda m: text(m + "\n"), check_cancel=lambda: autosync.UI.cancel)
        send({"t": "gpu_done", "ok": ok, "msg": msg})
    autosync.UI.cancel = False
    threading.Thread(target=run, daemon=True).start()
    return True


# ---------- Befehle ----------
def handle(msg):
    cmd = msg.get("cmd")
    if cmd == "hello":
        return {"models": list(autosync.RECOGNIZERS), "defaultModel": DEFAULT_MODEL, "langs": list(LANGS),
                "seps": [[k, label] for k, (label, _) in autosync.SEP_MODELS.items()],
                "sepDefault": autosync.SEP_DEFAULT, "cache": str(autosync.CACHE), "python": sys.executable,
                "state": str(STATE), "stages": STAGES, "running": job["running"]}
    if cmd == "gpuStatus":
        _warm.wait()
        with _heavy:
            return gpu_status(msg.get("device") or "auto")
    if cmd == "hardware":
        _warm.wait()
        with _heavy:
            if not job["running"]:
                autosync.DEVICE = msg.get("device") or "auto"
            return autosync.hardware_info()
    if cmd == "collect":
        return [str(f) for f in autosync.collect(msg.get("paths") or [])]
    if cmd == "tags":
        t, a = autosync.get_tags(Path(msg["file"]))
        return [t, a]
    if cmd == "existing":
        return [f for f in msg.get("files") or [] if Path(f).with_suffix(".ttml").exists()]
    if cmd == "start":
        return start(msg)
    if cmd == "cancel":
        autosync.UI.cancel = True
        autosync.stop_cross_prefetch()
        return True
    if cmd == "cacheSize":
        n, b = autosync.cache_size()
        return [n, b]
    if cmd == "clearCache":
        if job["running"]:
            raise RuntimeError("Während eines Laufs nicht möglich")
        return autosync.clear_cache()
    if cmd == "gpuDetect":
        return list(gpu_setup.detect())
    if cmd == "gpuSetup":
        if job["running"]:
            raise RuntimeError("Während eines Laufs nicht möglich")
        return gpu_setup_run()
    if cmd == "queueLoad":
        d = queue_load()
        if not d:
            return None
        todo = [f for f in queue_open(d) if Path(f).exists()]
        if not todo:
            queue_end(d)
            return None
        return {"queue": d, "todo": todo}
    if cmd == "queueDiscard":
        try:
            QUEUE.unlink()
        except Exception:
            pass
        return True
    if cmd == "snippet":
        _warm.wait()
        return snippet(msg["file"], msg.get("t", 0))
    if cmd == "release":
        cancel_idle()
        if not job["running"]:
            release_all()
            send({"t": "models", "loaded": False})
        return True
    if cmd == "ping":
        return "pong"
    raise RuntimeError(f"Unbekannter Befehl: {cmd}")


def serve(msg):
    rid = msg.get("id")
    try:
        send({"t": "reply", "id": rid, "ok": True, "data": handle(msg)})
    except Exception as e:
        send({"t": "reply", "id": rid, "ok": False, "error": str(e)})


def main():
    to_logfile(f"\n=== Sitzung {time.strftime('%Y-%m-%d %H:%M:%S')} (Verse) ===\n")
    send({"t": "ready", "python": sys.executable, "gpuEnv": gpu_setup.running_in_gpu_env()})
    threading.Thread(target=warmup, daemon=True).start()
    for line in _sock.makefile("rb"):
        line = line.decode("utf-8", "replace").strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception:
            continue
        if msg.get("cmd") == "quit":
            break
        # jeder Befehl in eigenem Faden: langsame Befehle (Grafikkarte prüfen, Vorhören) blockieren "Abbrechen" nicht
        threading.Thread(target=serve, args=(msg,), daemon=True).start()
    autosync.UI.cancel = True
    autosync.stop_cross_prefetch()


if __name__ == "__main__":
    main()
