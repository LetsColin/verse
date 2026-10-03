// @id beispiel-erweiterung
// @version 1.0.0
// @icon https://avatars.githubusercontent.com/u/39523898
// @name Beispiel-Erweiterung
// @name:en Example extension
// @description Zeigt, wie Erweiterungen Komponenten einfügen, Zustände lesen und Fenster öffnen.
// @description:en Shows how extensions inject components, read state and open windows.

// Erweiterungen verwenden dasselbe Format wie beim AMLL Player:
// Kopfzeilen mit // @id, // @version, // @icon (Pflicht) und dem globalen `extensionContext`.
// Verfügbar sind außerdem React, ReactDOM, Jotai und RadixTheme.

const { useAtomValue } = Jotai;
const { Button, Card, Text } = RadixTheme;
const ctx = extensionContext;

extensionContext.registerLocale({
	de: { greeting: "Hallo aus der Beispiel-Erweiterung!", nowPlaying: "Läuft gerade:" },
	en: { greeting: "Hello from the example extension!", nowPlaying: "Now playing:" },
});

// Kleine Karte oben auf der Startseite mit dem aktuellen Song
function NowPlayingCard() {
	const name = useAtomValue(ctx.amllStates.musicNameAtom);
	const t = ctx.i18n.t.bind(ctx.i18n);
	return React.createElement(
		Card,
		{ mb: "3", id: "beispiel-erweiterung-card" },
		React.createElement(Text, { as: "div", weight: "bold" }, t("greeting")),
		React.createElement(Text, { as: "div", size: "2", color: "gray" }, `${t("nowPlaying")} ${name || "–"}`),
		React.createElement(
			Button,
			{ mt: "2", size: "1", variant: "soft", onClick: () => ctx.windows.create("info", { title: "Beispiel-Fenster", width: 360, height: 200 }) },
			"Fenster öffnen",
		),
	);
}

// Eigener Bereich in den Erweiterungs-Einstellungen
function SettingsPanel() {
	return React.createElement(Text, { size: "2" }, "Hier könnten Einstellungen der Erweiterung stehen.");
}

// Inhalt des separaten Erweiterungsfensters
function InfoWindow() {
	const name = useAtomValue(ctx.amllStates.musicNameAtom);
	return React.createElement("div", { style: { padding: 16, fontFamily: "sans-serif" } }, `Fenster der Erweiterung. Song: ${name || "–"}`);
}

extensionContext.registerComponent("page.main.top", NowPlayingCard);
extensionContext.registerComponent("settings", SettingsPanel);
extensionContext.registerWindowComponent("info", InfoWindow);

extensionContext.addEventListener("extension-load", () => {
	console.log("[beispiel-erweiterung] geladen, Laufzeit:", extensionContext.runtime.kind);
});
