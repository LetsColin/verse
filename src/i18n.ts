import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.ts";

// Deutsch ist die Ausgangssprache: alle deutschen Texte stehen als Standardwerte direkt im Code.
// Weitere Sprachen werden als Ressourcen-Objekte ergänzt (siehe src/locales/).
let initialLanguage = "de";
try {
	initialLanguage =
		localStorage.getItem("amll-clone.language") ||
		(navigator.language.startsWith("de") ? "de" : "en");
} catch {}

i18n.use(initReactI18next).init({
	resources: {
		de: { translation: {} },
		en: { translation: en },
	},
	lng: initialLanguage,
	fallbackLng: false,
	interpolation: { escapeValue: false },
	returnEmptyString: false,
	keySeparator: false,
	nsSeparator: false,
});

export const AVAILABLE_LANGUAGES = [
	{ value: "de", label: "Deutsch" },
	{ value: "en", label: "English" },
	{ value: "cimode", label: "Lokalisierungs-ID / Localization ID" },
];

export default i18n;
