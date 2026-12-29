import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GaugeView } from "./view.ts";

const DIGITS_MS = 500;

/** The speed to write in digits: the live one changes at most twice a second, so it can be read. */
export function useSteadyTps({ phase, tps }: Pick<GaugeView, "phase" | "tps">): number | null {
	const live = phase !== "done";
	const latest = useRef(tps);
	const [steady, setSteady] = useState(tps);
	useLayoutEffect(() => {
		latest.current = tps;
	}, [tps]);
	useEffect(() => {
		if (!live) return;
		setSteady(latest.current);
		const timer = setInterval(() => setSteady(latest.current), DIGITS_MS);
		return () => clearInterval(timer);
	}, [live]);
	// Whether there is a speed at all never waits.
	return live && tps !== null && steady !== null ? steady : tps;
}
