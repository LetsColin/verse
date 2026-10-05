#!/bin/bash
# Automatischer Test auf GitHub: Verse im iPhone-Simulator starten. Mit -VerseCIServer führt die App
# selbst einen Testablauf aus (koppeln, abspielen, weiterspringen, Lyrics, Download) und protokolliert ihn.
set -x
OUT=ci-out
mkdir -p "$OUT" /tmp/verse-ci

# Testsong (Sprachausgabe von macOS) als AAC, ~15 s
say -r 120 -o /tmp/verse-ci/t.aiff "Hallo, das ist ein Test von Verse auf dem iPhone. Eins, zwei, drei, vier, fünf, sechs, sieben, acht, neun, zehn. Die Musik läuft weiter, auch im Hintergrund."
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
xcrun simctl install "$DEV" out/sim/Verse.app || { echo "::error::Installation im Simulator fehlgeschlagen"; exit 1; }

shot() { xcrun simctl io "$DEV" screenshot "$OUT/$1.png" > /dev/null 2>&1; }

# Spracherkennung für Auto-Sync erlauben: „simctl privacy“ kennt sie nicht → direkt in die Rechte-Datenbank des Simulators
TCC="$HOME/Library/Developer/CoreSimulator/Devices/$DEV/data/Library/TCC/TCC.db"
if [ -f "$TCC" ]; then
	sqlite3 "$TCC" ".schema access" > "$OUT/tcc-schema.txt" 2>&1 || true
	if sqlite3 "$TCC" "INSERT OR REPLACE INTO access (service, client, client_type, auth_value, auth_reason, auth_version, flags) VALUES ('kTCCServiceSpeechRecognition', 'de.colin.verse', 0, 2, 2, 1, 0);"; then
		echo "Spracherkennung im Simulator erlaubt"
	else
		echo "Spracherkennung konnte nicht erlaubt werden"
	fi
fi

xcrun simctl launch --console "$DEV" de.colin.verse -VerseCIServer http://127.0.0.1:47811 -VerseCIToken ci-test-token-0123456789-abcdefghij > "$OUT/app-1.log" 2>&1 &
for i in $(seq -w 1 50); do
	sleep 5
	shot "1-ablauf-$i"
	grep -q "\[CI .*\] Fertig\|FEHLER" "$OUT/server.log" && break
done
sleep 3
shot 1-ende
DATA=$(xcrun simctl get_app_container "$DEV" de.colin.verse data)
find "$DATA/Library/Verse" -type f -exec ls -la {} \; > "$OUT/app-dateien.txt" 2>&1

# Neustart ohne Testparameter: muss sich von selbst wieder verbinden und den Stand wiederherstellen
xcrun simctl terminate "$DEV" de.colin.verse
sleep 2
xcrun simctl launch --console "$DEV" de.colin.verse > "$OUT/app-2.log" 2>&1 &
sleep 15
shot 2-neustart

xcrun simctl spawn "$DEV" log show --last 5m --style compact --predicate 'process == "App"' > "$OUT/system.log" 2>&1 || true
ls -la ~/Library/Logs/DiagnosticReports/ > "$OUT/crashes.txt" 2>&1 || true
grep "ci-log" "$OUT/server.log" | sed 's/.*m=//' | node -e 'process.stdin.on("data",d=>process.stdout.write(decodeURIComponent(d.toString().replace(/\+/g," "))))' > "$OUT/ergebnis.txt" || true
cat "$OUT/ergebnis.txt"
# Release nur, wenn der Selbsttest vollständig und fehlerfrei durchlief
if ! grep -q "Fertig" "$OUT/ergebnis.txt" || grep -q "FEHLER" "$OUT/ergebnis.txt"; then
	echo "::error::Selbsttest im Simulator fehlgeschlagen"
	exit 1
fi
exit 0
