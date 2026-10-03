import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";
import { hapticsAtom } from "./features.ts";
import { isRealApp } from "./native.ts";
import { mobileStore } from "./store.ts";

/** Kurzes Vibrieren (nur in der echten App und wenn eingeschaltet) */
export function haptic(kind: "light" | "medium" | "select" | "success" = "light") {
	if (!isRealApp || !mobileStore.get(hapticsAtom)) return;
	if (kind === "select") Haptics.selectionChanged().catch(() => {});
	else if (kind === "success") Haptics.notification({ type: NotificationType.Success }).catch(() => {});
	else Haptics.impact({ style: kind === "medium" ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {});
}
