import { MagnifyingGlassIcon, ReloadIcon } from "@radix-ui/react-icons";
import { Box, Button, Card, Dialog, Flex, IconButton, Spinner, Text, TextField, Tooltip } from "@radix-ui/themes";
import { type FC, useCallback, useEffect, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import type { TTMLSearchResult } from "../global";

/** Synchronisiert die AMLL TTML DB und zeigt das Ergebnis als Toast */
export async function syncTTMLDB(silent = false) {
	const res = await window.amll.ttmldb.sync();
	if (silent && res.status !== "Failed") return res;
	switch (res.status) {
		case "Updated":
			toast.success(`AMLL TTML DB: ${res.count} Lyrics aktualisiert`);
			break;
		case "Skipped":
			if (!silent) toast.info("AMLL TTML DB ist aktuell");
			break;
		case "Empty":
			toast.warn("AMLL TTML DB ist leer");
			break;
		case "Failed":
			if (!silent) toast.error(`Synchronisation fehlgeschlagen: ${res.error}`);
			break;
	}
	return res;
}

export const TTMLImportDialog: FC<{
	initialQuery?: string;
	onImport: (ttml: string) => void;
}> = ({ initialQuery = "", onImport }) => {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState(initialQuery);
	const [results, setResults] = useState<TTMLSearchResult[]>([]);
	const [loading, setLoading] = useState(false);
	const [syncing, setSyncing] = useState(false);
	const [count, setCount] = useState(0);

	const search = useCallback(async (q: string) => {
		if (!q.trim()) {
			setResults([]);
			return;
		}
		setLoading(true);
		try {
			const words = q.trim();
			setResults(
				await window.amll.ttmldb.search(
					["title", "artist", "album", "lyric_text"].map((field) => ({ field, keyword: words })),
				),
			);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!open) return;
		setQuery(initialQuery);
		window.amll.ttmldb.count().then(async (c) => {
			setCount(c);
			if (c === 0) {
				setSyncing(true);
				await syncTTMLDB();
				setCount(await window.amll.ttmldb.count());
				setSyncing(false);
			}
			search(initialQuery.split(" - ")[0]);
		});
	}, [open, initialQuery, search]);

	useEffect(() => {
		const timer = setTimeout(() => search(query), 250);
		return () => clearTimeout(timer);
	}, [query, search]);

	return (
		<Dialog.Root open={open} onOpenChange={setOpen}>
			<Dialog.Trigger>
				<Button variant="soft">{t("amll.ttmlImportDialog.openButtonLabel", "Lyrics aus der AMLL TTML DB suchen / importieren")}</Button>
			</Dialog.Trigger>
			<Dialog.Content maxWidth="640px">
				<Dialog.Title>{t("amll.ttmlImportDialog.title", "Lyrics aus der AMLL TTML DB suchen / importieren")}</Dialog.Title>
				<Flex gap="2" align="center">
					<TextField.Root
						style={{ flex: 1 }}
						placeholder={t("amll.ttmlImportDialog.searchInput.placeholder", "Nach Songs, Lyrics, Interpreten suchen …")}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						autoFocus
					>
						<TextField.Slot>
							<MagnifyingGlassIcon />
						</TextField.Slot>
						<TextField.Slot>{loading && <Spinner />}</TextField.Slot>
					</TextField.Root>
					<Tooltip content={t("amll.ttmlImportDialog.sync.button", "Datenbank synchronisieren")}>
						<IconButton
							variant="soft"
							disabled={syncing}
							onClick={async () => {
								setSyncing(true);
								await syncTTMLDB();
								setCount(await window.amll.ttmldb.count());
								setSyncing(false);
								search(query);
							}}
						>
							{syncing ? <Spinner /> : <ReloadIcon />}
						</IconButton>
					</Tooltip>
				</Flex>
				<Text as="p" size="1" color="gray" mt="1">
					{syncing
						? t("amll.ttmlImportDialog.syncing", "Datenbank wird heruntergeladen …")
						: t("amll.ttmlImportDialog.count", "{{count}} Lyrics in der lokalen Datenbank", { count })}
				</Text>
				<Box mt="3" style={{ maxHeight: "50vh", overflowY: "auto" }}>
					{results.length === 0 && query.trim() && !loading && (
						<Text as="p" color="gray" align="center">
							{t("amll.ttmlImportDialog.noResults", "Keine Ergebnisse.")}
						</Text>
					)}
					{!query.trim() && (
						<Text as="p" color="gray" size="2">
							{t("amll.ttmlImportDialog.tip", "Gib oben Suchbegriffe ein und klicke auf einen Vorschlag, um die Lyrics direkt zu importieren.")}
						</Text>
					)}
					<Flex direction="column" gap="2">
						{results.map((r) => (
							<Card
								key={r.file_path}
								asChild
								style={{ cursor: "pointer" }}
								onClick={async () => {
									const ttml = await window.amll.ttmldb.get(r.file_path);
									if (!ttml) {
										toast.error(t("amll.ttmlImportDialog.notFound", "Lyrics-Datei nicht gefunden"));
										return;
									}
									onImport(ttml);
									setOpen(false);
									toast.success(t("amll.ttmlImportDialog.imported", "Lyrics importiert"));
								}}
							>
								<button type="button" style={{ textAlign: "left" }}>
									<Text as="div" weight="bold">
										{r.title || r.file_path}
									</Text>
									<Text as="div" size="2" color="gray">
										{[r.artist, r.album].filter(Boolean).join(" — ")}
									</Text>
									{r.author && (
										<Text as="div" size="1" color="gray">
											TTML: {r.author}
										</Text>
									)}
									{r.matched_line_preview.map((l) => (
										<Text as="div" size="1" key={l} style={{ opacity: 0.7 }}>
											… {l} …
										</Text>
									))}
								</button>
							</Card>
						))}
					</Flex>
				</Box>
				<Text as="p" size="1" color="gray" mt="3">
					<Trans i18nKey="amll.ttmlImportDialog.supportText">
						Die AMLL TTML DB ist eine freie, von der AMLL-Community aufgebaute Lyrics-Datenbank. Eigene Lyrics beitragen? Mehr dazu im{" "}
						<a href="#" onClick={(e) => { e.preventDefault(); window.amll.shell.openExternal("https://github.com/amll-dev/amll-ttml-db"); }}>
							GitHub-Repository
						</a>
						.
					</Trans>
				</Text>
				<Flex justify="end" mt="3">
					<Dialog.Close>
						<Button variant="soft" color="gray">
							{t("common.dialog.close", "Schließen")}
						</Button>
					</Dialog.Close>
				</Flex>
			</Dialog.Content>
		</Dialog.Root>
	);
};
