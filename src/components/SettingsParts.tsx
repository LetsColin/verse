import { Box, Card, Flex, Heading, Select, Slider, Switch, Text, TextField } from "@radix-ui/themes";
import { type PrimitiveAtom, type WritableAtom, useAtom } from "jotai";
import type { FC, ReactNode } from "react";

// ---------------------------------------------------------------------------
// Baukasten für Einstellungszeilen
// ---------------------------------------------------------------------------

export const Row: FC<{ label: ReactNode; description?: ReactNode; children: ReactNode }> = ({ label, description, children }) => (
	<Card mt="2" className="settings-row">
		<Flex align="center" gap="4" wrap="wrap">
			<Box style={{ flex: 1, minWidth: 220 }}>
				<Text as="div">{label}</Text>
				{description && (
					<Text as="div" size="1" color="gray" style={{ whiteSpace: "pre-line" }}>
						{description}
					</Text>
				)}
			</Box>
			{children}
		</Flex>
	</Card>
);

/** Abschnitt innerhalb einer Kategorie (Überschrift + Zeilen); wird von der Suche gefiltert */
export const Group: FC<{ title: ReactNode; id?: string; children: ReactNode }> = ({ title, id, children }) => (
	<section className="settings-group" id={id}>
		<Heading size="4" mb="1">
			{title}
		</Heading>
		{children}
	</section>
);

export type BoolAtom = WritableAtom<boolean, [boolean], void> | PrimitiveAtom<boolean>;

export const SwitchRow: FC<{ label: ReactNode; description?: ReactNode; configAtom: BoolAtom }> = ({ label, description, configAtom }) => {
	const [value, setValue] = useAtom(configAtom as PrimitiveAtom<boolean>);
	return (
		<Row label={label} description={description}>
			<Switch checked={value} onCheckedChange={setValue} />
		</Row>
	);
};

export function SelectRow<T extends string>({
	label,
	description,
	configAtom,
	options,
}: {
	label: ReactNode;
	description?: ReactNode;
	configAtom: WritableAtom<T, [T], void> | PrimitiveAtom<T>;
	options: { value: T; label: string }[];
}) {
	const [value, setValue] = useAtom(configAtom as PrimitiveAtom<T>);
	return (
		<Row label={label} description={description}>
			<Select.Root value={value} onValueChange={(v) => setValue(v as T)}>
				<Select.Trigger />
				<Select.Content>
					{options.map((o) => (
						<Select.Item key={o.value} value={o.value}>
							{o.label}
						</Select.Item>
					))}
				</Select.Content>
			</Select.Root>
		</Row>
	);
}

export const NumberRow: FC<{
	label: ReactNode;
	description?: ReactNode;
	configAtom: WritableAtom<number, [number], void> | PrimitiveAtom<number>;
	min?: number;
	max?: number;
	step?: number;
	slider?: boolean;
}> = ({ label, description, configAtom, min, max, step, slider }) => {
	const [value, setValue] = useAtom(configAtom as PrimitiveAtom<number>);
	return (
		<Row label={label} description={description}>
			<Flex gap="3" align="center" style={{ minWidth: slider ? 260 : undefined }}>
				{slider && (
					<Slider
						style={{ width: 160 }}
						min={min}
						max={max}
						step={step}
						value={[value]}
						onValueChange={([v]) => setValue(v)}
					/>
				)}
				<TextField.Root
					type="number"
					style={{ width: 90 }}
					min={min}
					max={max}
					step={step}
					value={String(value)}
					onChange={(e) => {
						const v = e.target.valueAsNumber;
						if (Number.isFinite(v)) setValue(v);
					}}
				/>
			</Flex>
		</Row>
	);
};

export const TextRow: FC<{
	label: ReactNode;
	description?: ReactNode;
	configAtom: WritableAtom<string, [string], void> | PrimitiveAtom<string>;
	placeholder?: string;
}> = ({ label, description, configAtom, placeholder }) => {
	const [value, setValue] = useAtom(configAtom as PrimitiveAtom<string>);
	return (
		<Row label={label} description={description}>
			<TextField.Root style={{ minWidth: 240 }} value={value} placeholder={placeholder} onChange={(e) => setValue(e.target.value)} />
		</Row>
	);
};
