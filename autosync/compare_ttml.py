"""Zwei TTML-Dateien desselben Songs vergleichen (z. B. alte gegen neue Einstellung).

  python compare_ttml.py alt.ttml neu.ttml [--zeit-alt 95] [--zeit-neu 60]

Ausgabe: mittlere und maximale Abweichung der Zeilen- und Wortanfänge, Zeilen mit anderem Text, Zeilen nur in
einer Datei, unsichere Zeilen laut .review.txt (falls vorhanden) und optional die Laufzeiten."""
import argparse
import difflib
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

NS = "{http://www.w3.org/ns/ttml}"
ROLE = "{http://www.w3.org/ns/ttml#metadata}role"


def sec(t):
    m, s = t.split(":")
    return int(m) * 60 + float(s)


def norm(w):
    return re.sub(r"[^\w]", "", w.lower())


def lines(path):
    """[(Text, [(Wort, Start, Ende), ...]), ...] - nur Hauptwörter (ohne Hintergrundgesang)."""
    out = []
    local = lambda e: e.tag.rsplit("}", 1)[-1]  # die App schreibt die Zeilen ohne Namensraum (<div xmlns="">)
    for p in (e for e in ET.parse(path).getroot().iter() if local(e) == "p"):
        ws = [(sp.text or "", sec(sp.get("begin")), sec(sp.get("end"))) for sp in p if local(sp) == "span"
              and sp.get(ROLE) != "x-bg" and sp.get("begin")]
        if ws:
            out.append((" ".join(w for w, _, _ in ws), ws))
    return out


def unsure(ttml):
    f = Path(ttml).with_suffix(".review.txt")
    if not f.exists():
        return 0
    return sum(1 for l in f.read_text(encoding="utf-8").splitlines() if re.match(r"^\d+:\d\d\.\d\s", l))


def compare(a, b):
    la, lb = lines(a), lines(b)
    sm = difflib.SequenceMatcher(None, [norm(t) for t, _ in la], [norm(t) for t, _ in lb], autojunk=False)
    starts, words, changed, only_a, only_b = [], [], 0, 0, 0
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for i, j in zip(range(i1, i2), range(j1, j2)):
                starts.append(abs(la[i][1][0][1] - lb[j][1][0][1]))
                words += [abs(x[1] - y[1]) for x, y in zip(la[i][1], lb[j][1])]
        elif tag == "replace":
            changed += max(i2 - i1, j2 - j1)
        elif tag == "delete":
            only_a += i2 - i1
        else:
            only_b += j2 - j1
    return {"zeilen_alt": len(la), "zeilen_neu": len(lb), "gleiche_zeilen": len(starts),
            "anders": changed, "nur_alt": only_a, "nur_neu": only_b,
            "start_mittel_ms": 1000 * sum(starts) / max(len(starts), 1), "start_max_ms": 1000 * max(starts, default=0),
            "wort_mittel_ms": 1000 * sum(words) / max(len(words), 1), "wort_max_ms": 1000 * max(words, default=0),
            "unsicher_alt": unsure(a), "unsicher_neu": unsure(b)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("alt")
    ap.add_argument("neu")
    ap.add_argument("--zeit-alt", type=float)
    ap.add_argument("--zeit-neu", type=float)
    a = ap.parse_args()
    r = compare(a.alt, a.neu)
    print(f"Zeilen: alt {r['zeilen_alt']}, neu {r['zeilen_neu']}, gleicher Text {r['gleiche_zeilen']}, "
          f"anderer Text {r['anders']}, nur alt {r['nur_alt']}, nur neu {r['nur_neu']}")
    print(f"Zeilenanfang: Mittel {r['start_mittel_ms']:.0f} ms, max {r['start_max_ms']:.0f} ms")
    print(f"Wortanfang:   Mittel {r['wort_mittel_ms']:.0f} ms, max {r['wort_max_ms']:.0f} ms")
    print(f"Unsichere Zeilen: alt {r['unsicher_alt']}, neu {r['unsicher_neu']}")
    if a.zeit_alt and a.zeit_neu:
        print(f"Laufzeit: alt {a.zeit_alt:.0f} s, neu {a.zeit_neu:.0f} s")
    return r


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
