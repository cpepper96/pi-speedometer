import type { RawFacts, ServerTiming, TimedSignal } from "./signals.ts";
import { estimateTokens } from "./text.ts";

export type Method = "server" | "streamed" | "boundary" | "estimated";

export interface ResponseTrace {
	requestAt: number;
	endAt: number;
	signals: readonly TimedSignal[];
	output: number;
	reasoning?: number;
	server?: ServerTiming;
	retried?: boolean;
	thinkingIsSummary?: boolean;
}

export interface Speed {
	method?: Method;
	tokens: number;
	ms: number;
	client?: { method: Method; tokens: number; ms: number };
	ttftMs?: number;
	firstOutputMs?: number;
	firstOutputEstimated?: boolean;
}

export const tps = (s: { tokens: number; ms: number }): number =>
	s.tokens > 0 && s.ms > 0 ? s.tokens / (s.ms / 1000) : NaN;

export const MIN_TOKENS = 50;
export const MIN_MS = 200;
const FIRST_BURST_MS = 5;
/**
 * Text shorter than this share of the billed reasoning must be a summary. Low,
 * because digits and some scripts take far fewer characters per token than prose.
 */
const COMPLETE_THINKING_SHARE = 0.4;
const LATE_SIGNAL_FACTOR = 5;
const LATE_SIGNAL_TPS = 3000;
const CLOCK_SLACK_MS = 250;

type ContentSignal = Extract<TimedSignal, { kind: "content" }>;

const tokensIn = (s: ContentSignal) => estimateTokens(s.size, s.channel === "tool");
const sum = (signals: readonly ContentSignal[]) => signals.reduce((a, s) => a + tokensIn(s), 0);

function firstBurstShare(arrivals: readonly ContentSignal[]): number {
	const total = sum(arrivals);
	if (!total) return 1;
	const cutoff = arrivals[0]!.t + FIRST_BURST_MS;
	return sum(arrivals.filter((s) => s.t <= cutoff)) / total;
}

export function billedTokens(
	usage: { output: number; reasoning?: number },
	facts: Pick<RawFacts, "reasoning" | "outputExcludesReasoning">,
): { output: number; reasoning?: number } {
	// Pi reports a missing reasoning count as 0 on some APIs, so only a raw 0 is trusted.
	const reasoning = facts.reasoning ?? (usage.reasoning || undefined);
	return { output: usage.output + (facts.outputExcludesReasoning ? (reasoning ?? 0) : 0), reasoning };
}

/** Why a response got no speed: too few visible tokens, or enough of them with no time in between. */
export const untimedReason = (s: { output: number; reasoning?: number | null }): "short" | "burst" =>
	s.output - (s.reasoning ?? 0) < MIN_TOKENS ? "short" : "burst";

export function splitTokens(trace: ResponseTrace): {
	visible: number;
	hidden: number;
	thinkingShown: boolean;
	guessed: boolean;
} {
	const text = trace.signals.filter((s): s is ContentSignal => s.kind === "content");
	const thinking = text.filter((s) => s.channel === "thinking");
	const visibleEstimate = sum(text.filter((s) => s.channel === "text" || s.channel === "tool"));
	const { output, reasoning } = trace;

	if (reasoning !== undefined && reasoning > 0) {
		const shown = !trace.thinkingIsSummary && sum(thinking) >= reasoning * COMPLETE_THINKING_SHARE;
		return shown
			? { visible: output, hidden: 0, thinkingShown: true, guessed: false }
			: { visible: Math.max(0, output - reasoning), hidden: reasoning, thinkingShown: false, guessed: false };
	}

	const summarized =
		text.some((s) => s.channel === "summary") || (thinking.length > 0 && trace.thinkingIsSummary === true);
	const all = visibleEstimate + (summarized ? 0 : sum(thinking));
	if (summarized || (reasoning === undefined && output > all * 2.5 + 100)) {
		const visible = Math.min(output, all);
		return { visible, hidden: output - visible, thinkingShown: !summarized, guessed: true };
	}
	return { visible: output, hidden: 0, thinkingShown: true, guessed: false };
}

function measureClient(trace: ResponseTrace): Speed {
	const { requestAt, signals, output } = trace;
	const { visible, hidden, thinkingShown } = splitTokens(trace);
	const arrivals = signals.filter(
		(s): s is ContentSignal =>
			s.kind === "content" && s.channel !== "summary" && (thinkingShown || s.channel !== "thinking"),
	);
	const opens = signals.filter((s) => s.kind === "open").map((s) => s.t);
	const first = arrivals[0]?.t;
	const last = arrivals.at(-1)?.t;
	const answer = signals.find((s) => s.kind === "content" && (s.channel === "text" || s.channel === "tool"));

	const result: Speed = { tokens: 0, ms: 0 };
	if (!trace.retried && answer) result.ttftMs = answer.t - requestAt;
	const setFirstOutput = (at: number, estimated = false) => {
		if (trace.retried || at < requestAt) return;
		result.firstOutputMs = at - requestAt;
		if (estimated) result.firstOutputEstimated = true;
	};
	const setSpeed = (method: Method, tokens: number, ms: number) => {
		if (tokens < MIN_TOKENS || ms < MIN_MS) return;
		Object.assign(result, { method, tokens, ms });
	};

	let hiddenMs = 0;
	let hiddenMsAfterFirst = 0;
	const isArrival = new Set<TimedSignal>(arrivals);
	let openAt: number | undefined;
	const closeGap = (end: number) => {
		if (openAt === undefined) return;
		hiddenMs += end - openAt;
		if (first !== undefined && openAt >= first) hiddenMsAfterFirst += end - openAt;
		openAt = undefined;
	};
	for (const s of signals) {
		if (s.kind === "open") openAt ??= s.t;
		else if (isArrival.has(s)) closeGap(s.t);
	}
	const endedHidden = openAt !== undefined;
	if (openAt !== undefined) hiddenMs += trace.endAt - openAt;

	const burst = arrivals.length ? firstBurstShare(arrivals) : 1;
	const visibleTokens = visible * (1 - burst);
	const visibleMs =
		first !== undefined && last !== undefined ? last - first - (hidden > 0 ? hiddenMsAfterFirst : 0) : 0;

	if (hidden <= 0) {
		if (first !== undefined) setFirstOutput(Math.min(first, opens[0] ?? first));
		setSpeed("streamed", visibleTokens, visibleMs);
		return result;
	}

	const visibleTps = visibleTokens >= MIN_TOKENS && visibleMs >= MIN_MS ? tps({ tokens: visibleTokens, ms: visibleMs }) : NaN;
	const limit = Number.isFinite(visibleTps) ? visibleTps * LATE_SIGNAL_FACTOR : LATE_SIGNAL_TPS;
	if (opens.length > 0 && hiddenMs > 0 && tps({ tokens: hidden, ms: hiddenMs }) <= limit) {
		const end = endedHidden || last === undefined ? trace.endAt : last;
		const startsWithText = first !== undefined && first <= opens[0]!;
		const start = startsWithText ? first : opens[0]!;
		setFirstOutput(start);
		setSpeed("boundary", output - (startsWithText ? visible * burst : 0), end - start);
		return result;
	}

	if (Number.isFinite(visibleTps)) {
		setSpeed("estimated", visibleTokens, visibleMs);
		setFirstOutput(first! - ((hidden + visible * burst) / visibleTps) * 1000, true);
	}
	return result;
}

export function applyServerTiming(speed: Speed, trace: ResponseTrace, server: ServerTiming): Speed {
	const tokens = trace.output - (server.afterFirstToken ? 1 : 0);
	const ms = server.generationMs;
	if (tokens < 1 || !(ms > 0) || ms > trace.endAt - trace.requestAt + CLOCK_SLACK_MS) return speed;
	const client = speed.method
		? { method: speed.method, tokens: speed.tokens, ms: speed.ms }
		: undefined;
	return { ...speed, method: "server", tokens, ms, client };
}

export function measure(trace: ResponseTrace): Speed {
	const speed = measureClient(trace);
	return trace.server ? applyServerTiming(speed, trace, trace.server) : speed;
}
