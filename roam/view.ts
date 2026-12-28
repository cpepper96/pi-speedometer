// Turns a reading into what every gauge draws. Pure, so it is tested without a page.
import type { Lap, Live, Reading } from "./contract.ts";

export interface GaugeView {
	readonly phase: Live["phase"] | "done";
	readonly phaseMs: number;
	readonly provider: string;
	readonly model: string;
	readonly tps: number | null;
	readonly estimated: boolean;
	/** The end of the scale. */
	readonly max: number;
	/** Earlier responses of the same model; `null` without any. */
	readonly best: number | null;
	readonly average: number | null;
	/** This response's tokens so far, or all of them once it is done. */
	readonly tokens: number;
	readonly lap: Lap | undefined;
}

export const lapTps = ({ speed }: Lap): number | null =>
	speed === null || speed.ms <= 0 ? null : speed.tokens / (speed.ms / 1000);

const SCALES = [50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 10_000];

/** The smallest scale with a little room above `top`. */
export const scaleFor = (top: number): number =>
	SCALES.find((end) => top <= end * 0.95) ?? Math.ceil(top / 10_000) * 10_000;

/** `undefined` before the first response. */
export function viewOf({ live, laps }: Reading): GaugeView | undefined {
	const lap = live === null ? laps.at(-1) : undefined;
	const now = live ?? lap;
	if (now === undefined) return undefined;
	const earlier = laps.filter(
		(each) => each !== lap && each.provider === now.provider && each.model === now.model && each.speed !== null,
	);
	const speeds = earlier.map((each) => lapTps(each) ?? 0);
	const tokens = earlier.reduce((sum, { speed }) => sum + (speed?.tokens ?? 0), 0);
	const ms = earlier.reduce((sum, { speed }) => sum + (speed?.ms ?? 0), 0);
	const best = speeds.length === 0 ? null : Math.max(...speeds);
	const tps = live === null ? (lap === undefined ? null : lapTps(lap)) : live.tps;
	return {
		phase: live?.phase ?? "done",
		phaseMs: live?.phaseMs ?? 0,
		provider: now.provider,
		model: now.model,
		tps,
		estimated: live !== null || lap?.speed?.method === "estimated",
		max: scaleFor(Math.max(tps ?? 0, best ?? 0, now.peak)),
		best,
		average: ms > 0 ? tokens / (ms / 1000) : null,
		tokens: live?.tokens ?? lap?.output ?? 0,
		lap,
	};
}

export const speedText = (tps: number | null, estimated: boolean): string =>
	tps === null
		? "–"
		: `${estimated ? "~" : ""}${tps < 100 ? tps.toFixed(1) : Math.round(tps).toLocaleString("en-US")}`;

export const durationText = (ms: number): string =>
	ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
