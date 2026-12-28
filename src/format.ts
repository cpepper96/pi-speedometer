import type { LiveState } from "./live.ts";
import { type Method, type Speed, tps } from "./measure.ts";

export interface TurnStat {
	provider: string;
	model: string;
	/** Upstream host behind a router such as OpenRouter. */
	host?: string;
	// `input` is uncached prompt tokens only, as in Pi.
	input: number;
	cacheRead: number;
	cacheWrite: number;
	output: number;
	reasoning?: number;
	speed: Speed;
	promptMs?: number;
	queueMs?: number;
	/** Whole turn including tool runs. Unset until the turn ends. */
	totalMs?: number;
}

const GAUGE_CELLS = 12;
const GAUGE_MAX_TPS = 300; // linear full scale; 25 tok/s per cell
const RAMP = "▁▂▃▄▅▆▇█";
// The 8 ramp glyphs stretched across the gauge width, one glyph per cell.
const GAUGE_RAMP = Array.from(
	{ length: GAUGE_CELLS },
	(_, i) => RAMP[Math.floor((i * RAMP.length) / GAUGE_CELLS)],
).join("");

/** Lit and unlit parts. Any speed above zero lights at least one cell. */
export function gauge(speed: number): [lit: string, unlit: string] {
	const cells =
		!Number.isFinite(speed) || speed <= 0
			? 0
			: Math.min(GAUGE_CELLS, Math.max(1, Math.floor((speed / GAUGE_MAX_TPS) * GAUGE_CELLS)));
	return [GAUGE_RAMP.slice(0, cells), "·".repeat(GAUGE_CELLS - cells)];
}

const rate = (n: number) => `${n.toFixed(1)} tok/s`;
const duration = (ms: number) => (ms < 10_000 ? `${ms.toFixed(0)}ms` : `${(ms / 1000).toFixed(1)}s`);
const count = (n: number) => Math.round(n).toLocaleString("en-US");

export const keyOf = (s: Pick<TurnStat, "provider" | "model" | "host">) =>
	`${s.provider}/${s.model}${s.host ? ` @ ${s.host}` : ""}`;

/** Prompt speed, only when the provider timed it. The client cannot separate it from network and queueing. */
export function prefillTps(s: TurnStat): number {
	return s.promptMs ? tps({ tokens: s.input + s.cacheWrite, ms: s.promptMs }) : NaN;
}

export interface Average {
	turns: number;
	timed: number;
	tokens: number;
	ms: number;
	estimated: boolean;
	ttftSum: number;
	ttftCount: number;
}

/** Averages weighted by time, so long responses count for more than short ones. */
export function averages(history: readonly TurnStat[]): Map<string, Average> {
	const groups = new Map<string, Average>();
	for (const s of history) {
		const key = keyOf(s);
		let a = groups.get(key);
		if (!a) {
			a = { turns: 0, timed: 0, tokens: 0, ms: 0, estimated: false, ttftSum: 0, ttftCount: 0 };
			groups.set(key, a);
		}
		a.turns++;
		if (s.speed.method) {
			a.timed++;
			a.tokens += s.speed.tokens;
			a.ms += s.speed.ms;
			a.estimated ||= s.speed.method === "estimated";
		}
		if (s.speed.ttftMs !== undefined) {
			a.ttftSum += s.speed.ttftMs;
			a.ttftCount++;
		}
	}
	return groups;
}

const averageRate = (a: Average | undefined) =>
	a?.timed ? `${a.estimated ? "~" : ""}${rate(tps(a))}` : undefined;

/** Speed that drives the gauge: this turn's, or the average after a reply too short to time. */
export function shownTps(s: TurnStat, avg?: Average): number {
	if (s.speed.method) return tps(s.speed);
	return avg?.timed ? tps(avg) : NaN;
}

export function formatTurn(s: TurnStat, avg?: Average): string {
	const { speed } = s;
	const average = averageRate(avg);
	const parts = [
		speed.method
			? `${speed.method === "estimated" ? "~" : ""}${rate(tps(speed))}`
			: average
				? `avg ${average} (last reply too short to time)`
				: "— tok/s (too short to time)",
	];
	if (speed.ttftMs !== undefined) parts.push(`ttft ${duration(speed.ttftMs)}`);
	// Only worth its space when hidden thinking came before the first visible text.
	if (speed.firstOutputMs !== undefined && (speed.ttftMs ?? 0) - speed.firstOutputMs > 50) {
		parts.push(`first output ${speed.firstOutputEstimated ? "~" : ""}${duration(speed.firstOutputMs)}`);
	}
	const prefill = prefillTps(s);
	if (Number.isFinite(prefill)) parts.push(`prefill ${count(prefill)} tok/s`);
	if (s.totalMs !== undefined) parts.push(`total ${(s.totalMs / 1000).toFixed(1)}s`);
	return parts.join("  ");
}

export function formatLive(state: LiveState): string | undefined {
	if (state.phase === "waiting") return undefined;
	if (state.phase === "stalled") return `no output for ${Math.floor(state.ms / 1000)}s`;
	const speed = state.tps === undefined ? undefined : `~${rate(state.tps)}`;
	if (state.phase === "output") return speed;
	return [
		`thinking ${Math.floor(state.ms / 1000)}s`,
		state.tokens === undefined ? undefined : `~${count(state.tokens)} tok`,
		speed,
	]
		.filter(Boolean)
		.join("  ");
}

const METHOD_LABEL: Record<Method, string> = {
	server: "server-reported",
	streamed: "measured",
	boundary: "measured, hidden reasoning",
	estimated: "estimated, hidden reasoning",
};

export function formatReport(history: readonly TurnStat[], recent: number): string {
	const turns = history.slice(-recent);
	const lines = [`Recent turns (last ${turns.length}):`];
	for (const s of turns) {
		const label = s.speed.method ? METHOD_LABEL[s.speed.method] : "not timed";
		lines.push(`  ${formatTurn(s)}  [${keyOf(s)}; ${label}]`);
	}
	lines.push("", "Session averages:");
	for (const [key, a] of averages(history)) {
		const ttft = a.ttftCount ? `  avg ttft ${duration(a.ttftSum / a.ttftCount)}` : "";
		lines.push(`  [${key}] ${averageRate(a) ?? "— tok/s"}  ${a.timed} of ${a.turns} turns timed${ttft}`);
	}
	return lines.join("\n");
}

const CSV_COLUMNS: [name: string, value: (s: TurnStat) => string | number | undefined][] = [
	["provider", (s) => s.provider],
	["model", (s) => s.model],
	["host", (s) => s.host],
	["method", (s) => s.speed.method],
	["tokPerSec", (s) => (s.speed.method ? tps(s.speed) : undefined)],
	["timedTokens", (s) => (s.speed.method ? s.speed.tokens : undefined)],
	["timedMs", (s) => (s.speed.method ? s.speed.ms : undefined)],
	["clientMethod", (s) => s.speed.client?.method],
	["clientTokPerSec", (s) => (s.speed.client ? tps(s.speed.client) : undefined)],
	["input", (s) => s.input],
	["cacheRead", (s) => s.cacheRead],
	["cacheWrite", (s) => s.cacheWrite],
	["output", (s) => s.output],
	["reasoning", (s) => s.reasoning],
	["ttftMs", (s) => s.speed.ttftMs],
	["firstOutputMs", (s) => s.speed.firstOutputMs],
	["firstOutputEstimated", (s) => (s.speed.firstOutputEstimated ? "true" : undefined)],
	["queueMs", (s) => s.queueMs],
	["prefillMs", (s) => s.promptMs],
	["prefillTokPerSec", (s) => (s.promptMs ? prefillTps(s) : undefined)],
	["totalMs", (s) => s.totalMs],
];

const csvCell = (v: string | number | undefined) => {
	if (v === undefined) return "";
	if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2);
	return /[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
};

export function formatCsv(history: readonly TurnStat[]): string {
	return [
		CSV_COLUMNS.map(([name]) => name).join(","),
		...history.map((s) => CSV_COLUMNS.map(([, value]) => csvCell(value(s))).join(",")),
		"",
	].join("\n");
}
