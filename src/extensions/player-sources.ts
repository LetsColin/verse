// Registrierte Audioquellen von Erweiterungen (registerPlayerSource)
const sources = new Map<string, EventTarget>();

export function registerSource(prefix: string, target: EventTarget) {
	sources.set(prefix, target);
}

export function unregisterSourcesOf(target: EventTarget) {
	for (const [prefix, t] of sources) if (t === target) sources.delete(prefix);
}

export function findPlayerSource(songId: string): EventTarget | undefined {
	for (const [prefix, target] of sources) if (songId.startsWith(prefix)) return target;
	return undefined;
}
