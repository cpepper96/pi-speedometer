import { untimedReason } from "../src/measure.ts";
import type { Lap, Live, Reading } from "./contract.ts";

export interface GaugeView {
	readonly phase: Live["phase"] | "done";
	readonly phaseMs: number;
	readonly provider: string;
	readonly model: string;
	readonly tps: number | null;
	readonly estimated: boolean;
	readonly max: number;
	readonly best: number | null;
	readonly average: number | null;
	readonly tokens: number;
	readonly lap: Lap | undefined;
}

export const lapTps = ({ speed }: Lap): number | null =>
	speed === null || speed.ms <= 0 ? null : speed.tokens / (speed.ms / 1000);

export const sameModel =
	(now: Pick<Lap, "provider" | "model">) =>
	(lap: Lap): boolean =>
		lap.provider === now.provider && lap.model === now.model && lap.speed !== null;

/** All tokens over all the time, so a long response counts for more than a short one. */
export function averageTps(laps: readonly Lap[]): number | null {
	const tokens = laps.reduce((sum, { speed }) => sum + (speed?.tokens ?? 0), 0);
	const ms = laps.reduce((sum, { speed }) => sum + (speed?.ms ?? 0), 0);
	return ms > 0 ? tokens / (ms / 1000) : null;
}

const SCALES = [50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 10_000];

export const scaleFor = (top: number): number =>
	SCALES.find((end) => top <= end * 0.95) ?? Math.ceil(top / 10_000) * 10_000;

export function viewOf({ live, laps }: Reading): GaugeView | undefined {
	const lap = live === null ? laps.at(-1) : undefined;
	const now = live ?? lap;
	if (now === undefined) return undefined;
	const isSame = sameModel(now);
	const earlier = laps.filter((each) => each !== lap && isSame(each));
	const speeds = earlier.map((each) => lapTps(each) ?? 0);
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
		average: averageTps(earlier),
		tokens: live?.tokens ?? lap?.output ?? 0,
		lap,
	};
}

/** An estimate gets no decimals: they would only flicker. */
const METHODS = {
	server: "methodServer",
	streamed: "methodStreamed",
	boundary: "methodBoundary",
	estimated: "methodEstimated",
} as const;

/** The message that says how a response was timed, or why it wasn't. */
export const methodOf = (lap: Lap) =>
	lap.speed ? METHODS[lap.speed.method] : untimedReason(lap) === "short" ? "methodShort" : "methodBurst";

export const speedText = (tps: number | null, estimated: boolean): string =>
	tps === null
		? "–"
		: `${estimated ? "~" : ""}${tps < 100 && !estimated ? tps.toFixed(1) : Math.round(tps).toLocaleString("en-US")}`;

export const durationText = (ms: number): string =>
	ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
