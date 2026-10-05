# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = ["av", "numpy"]
# ///
"""Hörprobe: Klicks an jedem Zeilen- und Wortanfang einer TTML, damit man hört, wo der Text danebenliegt.

  uv run check_clicks.py "Song.ttml"                      (Song-Datei gleichen Namens daneben: .mp3/.flac/...)
  uv run check_clicks.py "Song.ttml" --audio "Song.mp3" --modus gemischt --nur-zeilen
  uv run check_clicks.py "Song.ttml" --gesang             (Gesangsspur aus dem Zwischenspeicher statt dem Song)

Ausgabe: <Song>.clicks.wav (Stereo, 44,1 kHz).
  --modus getrennt (Standard): links der Song (mono), rechts nur die Klicks - mit Kopfhörern gut zu trennen
  --modus gemischt: Song in Stereo, Klicks auf beiden Seiten leise darübergelegt
Zeilenanfang: kurzer hoher, lauter Klick (2 kHz). Wortanfang: leiserer, tieferer Klick (900 Hz)."""
import argparse
import re
import sys
import wave
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np

SR = 44100
LINE_HZ, LINE_MS, LINE_VOL = 2000, 18, 0.55   # Zeilenanfang
WORD_HZ, WORD_MS, WORD_VOL = 900, 10, 0.22    # Wortanfang
AUDIO = (".mp3", ".flac", ".wav", ".m4a", ".ogg", ".opus", ".aac")


def sec(t):
    parts = t.replace("s", "").split(":")
    v = 0.0
    for p in parts:
        v = v * 60 + float(p)
    return v


def read_ttml(path):
    """[(Zeilenanfang, [Wortanfänge]), ...] - Hauptwörter und Hintergrundgesang."""
    local = lambda e: e.tag.rsplit("}", 1)[-1]
    out = []
    for p in (e for e in ET.parse(path).getroot().iter() if local(e) == "p"):
        words = [sec(sp.get("begin")) for sp in p.iter() if local(sp) == "span" and sp.get("begin")
                 and not any(local(c) == "span" for c in sp)]
        if words:
            out.append((min(words), sorted(words)))
    return out


def decode(path):
    import av
    with av.open(str(path)) as c:
        rs = av.AudioResampler(format="fltp", layout="stereo", rate=SR)
        parts = [f.to_ndarray() for fr in c.decode(audio=0) for f in rs.resample(fr)]
        parts += [f.to_ndarray() for f in rs.resample(None)]
    return np.concatenate(parts, axis=1).astype(np.float32)  # (2, n)


def click(hz, ms, vol):
    n = int(SR * ms / 1000)
    t = np.arange(n) / SR
    return (vol * np.sin(2 * np.pi * hz * t) * np.exp(-t / (ms / 1000 / 4))).astype(np.float32)


def cached_vocals(song):
    """Gesangsspur aus dem Zwischenspeicher der App (ohne neu zu rechnen), sonst None."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    try:
        import autosync as A
    except Exception:
        return None
    for name in [A.SEP_DEFAULT] + [k for k in A.SEP_MODELS if k != A.SEP_DEFAULT]:
        f = A.CACHE / f"{A.file_key(song, '' if name == 'htdemucs' else '|' + name)}.wav"
        if f.exists():
            return f
    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ttml")
    ap.add_argument("--audio", help="Audiodatei (Standard: gleicher Name wie die TTML)")
    ap.add_argument("--gesang", action="store_true", help="Gesangsspur aus dem Zwischenspeicher nutzen")
    ap.add_argument("--modus", choices=["getrennt", "gemischt"], default="getrennt")
    ap.add_argument("--nur-zeilen", action="store_true", help="nur Zeilenanfänge klicken")
    ap.add_argument("--nur-woerter", action="store_true", help="nur Wortanfänge klicken")
    a = ap.parse_args()
    ttml = Path(a.ttml)
    song = Path(a.audio) if a.audio else next((ttml.with_suffix(x) for x in AUDIO if ttml.with_suffix(x).exists()), None)
    if not song or not song.exists():
        sys.exit("Audiodatei nicht gefunden (mit --audio angeben).")
    src = song
    if a.gesang:
        v = cached_vocals(song)
        if v is None:
            sys.exit("Keine Gesangsspur im Zwischenspeicher (Song erst in der App verarbeiten).")
        src = v
    audio = decode(src)
    n = audio.shape[1]
    clicks = np.zeros(n, dtype=np.float32)
    lc, wc = click(LINE_HZ, LINE_MS, LINE_VOL), click(WORD_HZ, WORD_MS, WORD_VOL)
    lines = read_ttml(ttml)
    for start, words in lines:
        if not a.nur_zeilen:
            for w in words:
                if abs(w - start) > 1e-3:
                    i = int(w * SR)
                    clicks[i:i + len(wc)] += wc[:max(0, min(len(wc), n - i))]
        if not a.nur_woerter:
            i = int(start * SR)
            clicks[i:i + len(lc)] += lc[:max(0, min(len(lc), n - i))]
    if a.modus == "getrennt":
        out = np.stack([audio.mean(axis=0), clicks])
    else:
        out = audio * 0.8 + clicks[None] * 0.8
    out = np.clip(out, -1, 1)
    f = ttml.with_suffix(".clicks.wav")
    with wave.open(str(f), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((out.T * 32767).astype(np.int16).tobytes())
    print(f"{f}  ({len(lines)} Zeilen, {sum(len(ws) for _, ws in lines)} Wörter, Quelle: "
          f"{'Gesangsspur' if a.gesang else 'Song'}, Modus {a.modus})")


if __name__ == "__main__":
    main()
