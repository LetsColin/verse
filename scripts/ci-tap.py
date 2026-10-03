#!/usr/bin/env python3
"""Nur für den automatischen Test: tippt im iPhone-Simulator auf ein Element mit passender Beschriftung (über idb)."""
import json
import subprocess
import sys

udid = sys.argv[1]
target = sys.argv[2]


def elements():
    out = subprocess.run(["idb", "ui", "describe-all", "--udid", udid, "--json"], capture_output=True, text=True, timeout=60).stdout
    try:
        data = json.loads(out)
    except json.JSONDecodeError:
        data = [json.loads(line) for line in out.splitlines() if line.strip().startswith("{")]
    flat = []

    def walk(items):
        for e in items if isinstance(items, list) else [items]:
            flat.append(e)
            walk(e.get("children") or [])

    walk(data)
    return flat


def label(e):
    return " ".join(str(e.get(k) or "") for k in ("AXLabel", "AXValue", "title")).strip()


if target == "--dump":
    for e in elements():
        print(e.get("type"), "|", label(e), "|", e.get("frame"))
    sys.exit(0)

if target == "--swipe-down":
    subprocess.run(["idb", "ui", "swipe", "--udid", udid, "200", "180", "200", "700", "--duration", "0.3"], timeout=30)
    sys.exit(0)

found = [e for e in elements() if target.lower() in label(e).lower() and e.get("frame")]
# kleinstes passendes Element (meist der Knopf selbst, nicht der Container)
found.sort(key=lambda e: e["frame"]["width"] * e["frame"]["height"])
if not found:
    print("nicht gefunden:", target)
    sys.exit(1)
f = found[0]["frame"]
x, y = f["x"] + f["width"] / 2, f["y"] + f["height"] / 2
print("tippe", target, "→", round(x), round(y), label(found[0]))
subprocess.run(["idb", "ui", "tap", "--udid", udid, str(round(x)), str(round(y))], timeout=30)
