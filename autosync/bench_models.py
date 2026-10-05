# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = ["faster-whisper", "mutagen", "demucs", "numpy", "torch<2.9", "torchaudio<2.9", "num2words", "qwen-asr", "audio-separator[cpu]", "audioread"]
# ///
"""Erkennungs-Modelle vergleichen: Wortfehlerrate und Anteil nicht gehörter Zeilen.

Songs mit bekanntem Text: neben jeder Audiodatei liegt eine .txt mit dem richtigen Songtext.
  uv run bench_models.py "C:\\Musik\\Testsongs"                       (Whisper, Qwen 0.6B, Qwen 1.7B)
  uv run bench_models.py "C:\\Musik\\Testsongs" --engines whisper qwen06 --frisch
Ausgabe: Tabelle im Terminal und bench_results.csv (Semikolon, für Excel).
Nutzt denselben Ablauf wie die App (Gesang trennen, abhören mit allen Filtern) und den Zwischenspeicher."""
import argparse
import csv
import time
from pathlib import Path

import autosync as A


def align(ref, hyp):
    """Levenshtein über Wörter. Gibt (Wortfehlerrate, Menge der richtig gehörten Textwörter) zurück."""
    n, m = len(ref), len(hyp)
    d = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1):
        d[i][0] = i
    for j in range(m + 1):
        d[0][j] = j
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (ref[i - 1] != hyp[j - 1]))
    hit, i, j = set(), n, m
    while i > 0 and j > 0:
        if d[i][j] == d[i - 1][j - 1] + (ref[i - 1] != hyp[j - 1]):
            if ref[i - 1] == hyp[j - 1]:
                hit.add(i - 1)
            i, j = i - 1, j - 1
        elif d[i][j] == d[i - 1][j] + 1:
            i -= 1
        else:
            j -= 1
    return d[n][m] / max(n, 1), hit


def wer(ref, hyp):
    """Wortfehlerrate: (Ersetzungen + Auslassungen + Einfügungen) / Wörter im Text."""
    return align(ref, hyp)[0]


def unheard_lines(lines, hyp):
    """Anteil der Textzeilen, von denen weniger als ein Drittel der Wörter gehört wurde."""
    hit = align([w for l in lines for w in l], hyp)[1]
    k, miss = 0, 0
    for l in lines:
        if sum(1 for i in range(k, k + len(l)) if i in hit) < len(l) / 3:
            miss += 1
        k += len(l)
    return miss / max(len(lines), 1)


ENGINES = {"whisper": "Whisper large-v3-turbo", "qwen06": "Qwen3-ASR 0.6B", "qwen17": "Qwen3-ASR 1.7B"}


def mem_info():
    """(maximaler Grafikspeicher in GB oder None, Arbeitsspeicher des Prozesses in GB oder None)."""
    vram = ram = None
    try:
        import torch
        if torch.cuda.is_available():
            vram = torch.cuda.max_memory_allocated() / 1e9  # nur PyTorch (Qwen); CTranslate2 (Whisper) zählt hier nicht
    except Exception:
        pass
    try:
        import psutil
        ram = psutil.Process().memory_info().rss / 1e9
    except Exception:
        pass
    return vram, ram


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("paths", nargs="+", help="Songs oder Ordner (jeweils mit .txt daneben)")
    ap.add_argument("--engines", nargs="+", default=list(ENGINES),
                    help="Kurzname (whisper, qwen06, qwen17) oder Anzeigename aus der App")
    ap.add_argument("--lang", default="en", help="Sprachcode oder auto")
    ap.add_argument("--no-vad", dest="vad", action="store_false")
    ap.add_argument("--frisch", action="store_true", help="Erkennung neu rechnen statt aus dem Zwischenspeicher "
                                                          "(für echte Laufzeiten)")
    ap.add_argument("--csv", default="bench_results.csv")
    args = ap.parse_args()
    A.UI.log = staticmethod(lambda m: None)
    songs = [p for p in A.collect(args.paths) if p.with_suffix(".txt").exists()]
    if not songs:
        raise SystemExit("Keine Songs mit .txt daneben gefunden.")
    names = [ENGINES.get(e, e) for e in args.engines]
    print(f"{len(songs)} Songs, Engines: {', '.join(names)}\n")
    head = f"{'Engine':24s} {'Song':32s} {'WER':>6s} {'n. geh.':>8s} {'Halluz.':>7s} {'Zeit':>6s} {'VRAM':>6s} {'RAM':>6s}"
    print(head)
    print("-" * len(head))
    rows, nonce = [], str(time.time()) if args.frisch else ""

    class Fresh(A.Models):
        key = property(lambda self: A.Models.key.fget(self) + (f"|frisch{nonce}" if nonce else ""))

    for name in names:
        models, tot = Fresh(name), []
        try:
            import torch
            if torch.cuda.is_available():
                torch.cuda.reset_peak_memory_stats()
        except Exception:
            pass
        for p in songs:
            lines = [[A.norm(w) for w in l["words"] if A.norm(w)] for l in
                     A.parse_lyrics(p.with_suffix(".txt").read_text(encoding="utf-8-sig"))]
            lines = [l for l in lines if l]
            voc = A.cached_vocals(p)  # Gesangsspur aus dem Zwischenspeicher, wenn vorhanden
            arr = A.load_arr(voc)
            env = A.vocal_env(arr)
            lang = None if args.lang == "auto" else args.lang
            t0 = time.perf_counter()
            try:
                heard = A.hear(models, voc, arr, lang, env, args.vad)
            except Exception as e:
                print(f"{name[:24]:24s} {p.stem[:32]:32s} FEHLER: {e}", flush=True)
                rows.append([name, p.stem, "", "", "", "", "", "", f"Fehler: {e}"])
                continue
            dt = time.perf_counter() - t0
            hyp = [A.norm(w[0]) for s in heard for w in s if A.norm(w[0])]
            w, u, h = wer([w for l in lines for w in l], hyp), unheard_lines(lines, hyp), A.STATS["dropped"]
            vram, ram = mem_info()
            tot.append((w, u, h, dt))
            fmt = lambda x: f"{x:.1f}" if x is not None else "-"
            print(f"{name[:24]:24s} {p.stem[:32]:32s} {w:6.1%} {u:8.1%} {h:7d} {dt:5.0f}s {fmt(vram):>6s} "
                  f"{fmt(ram):>6s}", flush=True)
            rows.append([name, p.stem, f"{w:.4f}", f"{u:.4f}", h, f"{dt:.1f}", fmt(vram), fmt(ram), ""])
        models.release()
        if tot:
            n = len(tot)
            print(f"{'= ' + name:24s} {'GESAMT (' + str(n) + ' Songs)':32s} {sum(x[0] for x in tot) / n:6.1%} "
                  f"{sum(x[1] for x in tot) / n:8.1%} {sum(x[2] for x in tot):7d} {sum(x[3] for x in tot):5.0f}s\n",
                  flush=True)
            rows.append([name, "GESAMT", f"{sum(x[0] for x in tot) / n:.4f}", f"{sum(x[1] for x in tot) / n:.4f}",
                         sum(x[2] for x in tot), f"{sum(x[3] for x in tot):.1f}", "", "", ""])
    with open(args.csv, "w", newline="", encoding="utf-8-sig") as f:
        wr = csv.writer(f, delimiter=";")
        wr.writerow(["Engine", "Song", "WER", "nicht_gehoerte_Zeilen", "Halluzinationen_verworfen", "Laufzeit_s",
                     "max_VRAM_GB", "RAM_GB", "Hinweis"])
        wr.writerows(rows)
    print(f"Ergebnisse gespeichert: {Path(args.csv).resolve()}")


if __name__ == "__main__":
    main()
