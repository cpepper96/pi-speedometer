// The style of speedometer a person picked, kept in their browser for every session.
import { oneOf } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";

export const STYLES = ["sport", "vintage", "digital"] as const;
export type StyleName = (typeof STYLES)[number];

const StyleSlot = plugin("cpepper96.speedometer").pageSlot<StyleName>("style", {
	initial: "sport",
	stored: { version: 1, schema: oneOf(...STYLES) },
});

export const useStyle = () => usePageSlot(StyleSlot, "all");
