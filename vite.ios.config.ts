import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import wasm from "vite-plugin-wasm";

// Web-Teil der nativen iPhone-App (Capacitor): nur die Handy-Oberfläche, als index.html
export default defineConfig({
	base: "/",
	plugins: [
		react(),
		wasm(),
		{
			name: "verse-ios-index",
			async closeBundle() {
				await rename(resolve(__dirname, "dist-ios/mobile.html"), resolve(__dirname, "dist-ios/index.html"));
				// Versionsangaben: zeigt die App an, und Verse am PC liest sie beim Hinterlegen der .ipa
				const pkg = JSON.parse(readFileSync(resolve(__dirname, "package.json"), "utf8"));
				await writeFile(
					resolve(__dirname, "dist-ios/build.json"),
					JSON.stringify({
						version: pkg.version,
						build: process.env.VERSE_BUILD || "0",
						date: new Date().toISOString().slice(0, 10),
						notes: process.env.VERSE_NOTES || "",
					}),
				);
			},
		},
	],
	build: {
		target: "esnext",
		outDir: "dist-ios",
		emptyOutDir: true,
		chunkSizeWarningLimit: 4096,
		rollupOptions: { input: { mobile: resolve(__dirname, "mobile.html") } },
	},
	optimizeDeps: { exclude: ["@applemusic-like-lyrics/fft"] },
});
