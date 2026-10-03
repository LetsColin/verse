import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import wasm from "vite-plugin-wasm";

export default defineConfig({
	base: "./",
	plugins: [react(), wasm()],
	server: { port: 5173, strictPort: true },
	build: {
		target: "esnext",
		outDir: "dist",
		emptyOutDir: true,
		chunkSizeWarningLimit: 4096,
		rollupOptions: {
			// Desktop-App + iPhone-App (wird vom Handy-Server ausgeliefert)
			input: {
				main: resolve(__dirname, "index.html"),
				mobile: resolve(__dirname, "mobile.html"),
			},
		},
	},
	optimizeDeps: {
		exclude: ["@applemusic-like-lyrics/fft"],
	},
});
