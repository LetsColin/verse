#!/bin/bash
# Automatischer Test auf GitHub: Verse im iPhone-Simulator starten, koppeln, abspielen, herunterladen, neu starten.
# Tippt über idb (Facebook) auf Elemente anhand ihrer Beschriftung; Screenshots + Protokolle landen in ci-out/.
set -x
OUT=ci-out
mkdir -p "$OUT" /tmp/verse-ci

# Testsong (Sprachausgabe von macOS) als AAC, ~20 s
say -r 120 -o /tmp/verse-ci/t.aiff "Hallo, das ist ein Test von Verse auf dem iPhone. Eins, zwei, drei, vier, fünf, sechs, sieben, acht, neun, zehn. Die Musik läuft weiter, auch im Hintergrund."
afconvert -f m4af -d aac /tmp/verse-ci/t.aiff /tmp/verse-ci/t.m4a

node scripts/ci-mock-pc.cjs > "$OUT/server.log" 2>&1 &
sleep 2

# idb zum Tippen im Simulator
brew tap facebook/fb > "$OUT/idb-install.log" 2>&1
brew install facebook/fb/idb-companion >> "$OUT/idb-install.log" 2>&1
pip3 install --quiet fb-idb --break-system-packages >> "$OUT/idb-install.log" 2>&1 || pip3 install --quiet fb-idb >> "$OUT/idb-install.log" 2>&1
# idb sucht den Companion unter /usr/local/bin, Homebrew liegt auf Apple-Silicon unter /opt/homebrew
COMP=$(command -v idb_companion || ls "$(brew --prefix)"/bin/idb_companion 2>/dev/null)
echo "idb_companion: $COMP" >> "$OUT/idb-install.log"
[ -n "$COMP" ] && sudo mkdir -p /usr/local/bin && sudo ln -sf "$COMP" /usr/local/bin/idb_companion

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
tap() { python3 scripts/ci-tap.py "$DEV" "$1" >> "$OUT/taps.log" 2>&1; }

xcrun simctl launch --console "$DEV" de.colin.verse > "$OUT/app-1.log" 2>&1 &
sleep 15
shot 1-start

# QR-Code-Link aus Verse am PC → iOS fragt „In Verse öffnen?“
xcrun simctl openurl "$DEV" "verse://pair?u=http%3A%2F%2F127.0.0.1%3A47811&t=citest" &
sleep 4
tap "Open" || tap "Öffnen"
sleep 12
shot 2-gekoppelt

# Playlist öffnen und abspielen (nativer Player)
tap "CI Playlist"
sleep 3
shot 3-playlist
tap "Abspielen"
sleep 8
shot 4-spielt

# Lyrics-Seite über den Mini-Player
tap "Testsong eins"
sleep 5
shot 5-lyrics
python3 scripts/ci-tap.py "$DEV" --swipe-down >> "$OUT/taps.log" 2>&1
sleep 3

# Herunterladen
tap "Aufs iPhone laden"
sleep 10
shot 6-download
DATA=$(xcrun simctl get_app_container "$DEV" de.colin.verse data)
find "$DATA/Library/Verse" -type f > "$OUT/app-dateien.txt" 2>&1

# Neustart: muss sich von selbst wieder verbinden und den Stand wiederherstellen
xcrun simctl terminate "$DEV" de.colin.verse
sleep 2
xcrun simctl launch --console "$DEV" de.colin.verse > "$OUT/app-2.log" 2>&1 &
sleep 15
shot 7-neustart

python3 scripts/ci-tap.py "$DEV" --dump > "$OUT/ui-baum.txt" 2>&1
xcrun simctl spawn "$DEV" log show --last 5m --style compact --predicate 'process == "App"' > "$OUT/system.log" 2>&1 || true
ls -la ~/Library/Logs/DiagnosticReports/ > "$OUT/crashes.txt" 2>&1 || true
exit 0
