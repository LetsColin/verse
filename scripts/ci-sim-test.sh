#!/bin/bash
# Automatischer Test auf GitHub: Verse im iPhone-Simulator starten, koppeln, neu starten – mit Screenshots.
set -x
OUT=ci-out
mkdir -p "$OUT" /tmp/verse-ci

# Testsong (Sprachausgabe von macOS) als AAC
say -o /tmp/verse-ci/t.aiff "Hallo, das ist ein Test von Verse auf dem iPhone."
afconvert -f m4af -d aac /tmp/verse-ci/t.aiff /tmp/verse-ci/t.m4a

node scripts/ci-mock-pc.cjs > "$OUT/server.log" 2>&1 &
sleep 2

DEV=$(xcrun simctl list devices available -j | node -e '
const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
const all = Object.entries(d.devices).filter(([r]) => r.includes("iOS")).flatMap(([, l]) => l);
const pick = [...all].reverse().find((x) => /^iPhone \d+$/.test(x.name)) || all.find((x) => x.name.startsWith("iPhone"));
console.log(pick.udid);
')
echo "Simulator: $DEV"
xcrun simctl boot "$DEV"
xcrun simctl bootstatus "$DEV" -b
xcrun simctl ui "$DEV" appearance dark
xcrun simctl install "$DEV" out/sim/Verse.app

shot() { xcrun simctl io "$DEV" screenshot "$OUT/$1.png"; }

xcrun simctl launch --console "$DEV" de.colin.verse > "$OUT/app-1.log" 2>&1 &
sleep 15
shot 1-start

# QR-Code-Link aus Verse am PC
xcrun simctl openurl "$DEV" "verse://pair?u=http%3A%2F%2F127.0.0.1%3A47811&t=citest"
sleep 15
shot 2-gekoppelt

# Neustart: muss sich von selbst wieder verbinden
xcrun simctl terminate "$DEV" de.colin.verse
sleep 2
xcrun simctl launch --console "$DEV" de.colin.verse > "$OUT/app-2.log" 2>&1 &
sleep 15
shot 3-neustart

xcrun simctl spawn "$DEV" log show --last 3m --style compact --predicate 'process == "App"' > "$OUT/system.log" 2>&1 || true
ls -la ~/Library/Logs/DiagnosticReports/ > "$OUT/crashes.txt" 2>&1 || true
exit 0
