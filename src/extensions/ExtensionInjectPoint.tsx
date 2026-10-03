import { ExclamationTriangleIcon } from "@radix-ui/react-icons";
import { Callout } from "@radix-ui/themes";
import { useAtomValue } from "jotai";
import { Component, type ComponentType, type FC, Fragment, type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import i18n from "../i18n.ts";
import { loadedExtensionAtom } from "./state.ts";

class InjectErrorBoundary extends Component<
	{ id: string; point: string; hideCallout?: boolean; children: ReactNode },
	{ error?: Error }
> {
	state: { error?: Error } = {};
	static getDerivedStateFromError(error: Error) {
		return { error };
	}
	componentDidCatch(error: Error) {
		toast.error(
			i18n.t("extension.inject.error.toastText", "Erweiterung {{id}} hat beim Einfügen in {{point}} einen Fehler verursacht:\n{{error}}", {
				id: this.props.id,
				point: this.props.point,
				error: error.message,
			}),
		);
	}
	render() {
		if (this.state.error) {
			if (this.props.hideCallout) return null;
			return (
				<Callout.Root color="red">
					<Callout.Icon>
						<ExclamationTriangleIcon />
					</Callout.Icon>
					<Callout.Text>
						{i18n.t("extension.inject.error.calloutText", "Erweiterung {{id}} hat beim Einfügen in {{point}} einen Fehler verursacht:", {
							id: this.props.id,
							point: this.props.point,
						})}{" "}
						{this.state.error.message}
					</Callout.Text>
				</Callout.Root>
			);
		}
		return this.props.children;
	}
}

/** Stelle in der Oberfläche, an der Erweiterungen eigene React-Komponenten einfügen können */
export const ExtensionInjectPoint: FC<{ injectPointName: string; hideErrorCallout?: boolean }> = ({
	injectPointName,
	hideErrorCallout,
}) => {
	useTranslation();
	const loaded = useAtomValue(loadedExtensionAtom);
	const injected = useMemo(
		() =>
			loaded
				.map((v) => [v.extensionMeta.id, v.context.registeredInjectPointComponent[injectPointName]] as [string, ComponentType | undefined])
				.filter((v): v is [string, ComponentType] => !!v[1]),
		[loaded, injectPointName],
	);
	return (
		<Fragment>
			{injected.map(([id, Comp]) => (
				<InjectErrorBoundary key={id} id={id} point={injectPointName} hideCallout={hideErrorCallout}>
					<Comp />
				</InjectErrorBoundary>
			))}
		</Fragment>
	);
};
