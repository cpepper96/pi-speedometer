// The gauge a person picked, kept in their browser for every session.
import { oneOf } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";

export const GAUGES = ["dial", "bars", "race"] as const;
export type GaugeName = (typeof GAUGES)[number];

const GaugeSlot = plugin("cpepper96.speedometer").pageSlot<GaugeName>("gauge", {
	initial: "dial",
	stored: { version: 1, schema: oneOf(...GAUGES) },
});

export const useGauge = () => usePageSlot(GaugeSlot, "all");
