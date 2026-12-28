/**
 * Works out how fast a response was generated. Pure: no Pi, clock or I/O.
 *
 * Methods, most trustworthy first:
 * - server:    the provider reported its own generation time
 * - streamed:  every token was visible, so timing the stream is enough
 * - boundary:  reasoning was hidden, but the provider signalled when it began
 * - estimated: reasoning was hidden with no usable start signal, so the visible
 *              part's speed stands in for the whole response
 */
import type { RawFacts, ServerTiming, TimedSignal } from "./signals.ts";
import { estimateTokens } from "./text.ts";

export type Method = "server" | "streamed" | "boundary" | "estimated";

export interface ResponseTrace {
	/** When the request was sent. */
	requestAt: number;
	/** When the response finished. */
	endAt: number;
	signals: readonly TimedSignal[];
	/** Billed output tokens, reasoning included. */
	output: number;
	/** Reasoning tokens, or undefined when the provider did not say. */
	reasoning?: number;
	server?: ServerTiming;
	/** An HTTP attempt failed first, so time since the request is not the provider's speed. */
	retried?: boolean;
	/** This model only ever shows summaries of its thinking, however long they are. */
	thinkingIsSummary?: boolean;
}

export interface Speed {
	/** Undefined when there was too little to time. */
	method?: Method;
	/** Tokens and milliseconds behind the speed, so averages can be weighted. */
	tokens: number;
	ms: number;
	/** What the client measured, kept beside a server-reported speed. */
	client?: { method: Method; tokens: number; ms: number };
	/** Request to first visible text or tool call. */
	ttftMs?: number;
	/** Request to first generated token, hidden ones included. */
	firstOutputMs?: number;
	firstOutputEstimated?: boolean;
}

export const tps = (s: { tokens: number; ms: number }): number =>
	s.tokens > 0 && s.ms > 0 ? s.tokens / (s.ms / 1000) : NaN;

/** Below these, network jitter and chunking swamp the result. */
export const MIN_TOKENS = 50;
export const MIN_MS = 200;
/** Chunks this close to the first one were already waiting when it arrived. */
const FIRST_BURST_MS = 5;
/**
 * Text shorter than this share of the billed reasoning must be a summary. Low,
 * because digits and some scripts take far fewer characters per token than prose.
 */
const COMPLETE_THINKING_SHARE = 0.4;
/** Hidden reasoning this much faster than visible text means a late start signal. */
const LATE_SIGNAL_FACTOR = 5;
const LATE_SIGNAL_TPS = 3000;

type ContentSignal = Extract<TimedSignal, { kind: "content" }>;

const tokensIn = (s: ContentSignal) => estimateTokens(s.size, s.channel === "tool");
const sum = (signals: readonly ContentSignal[]) => signals.reduce((a, s) => a + tokensIn(s), 0);

/** Share of visible output generated before the clock could start. */
function firstBurstShare(arrivals: readonly ContentSignal[]): number {
	const total = sum(arrivals);
	if (!total) return 1;
	const cutoff = arrivals[0]!.t + FIRST_BURST_MS;
	return sum(arrivals.filter((s) => s.t <= cutoff)) / total;
}

/** The billed output, reasoning included, and how much of it was reasoning. */
export function billedTokens(
	usage: { output: number; reasoning?: number },
	facts: Pick<RawFacts, "reasoning" | "outputExcludesReasoning">,
): { output: number; reasoning?: number } {
	// Pi reports a missing reasoning count as 0 on some APIs, so only a raw 0 is trusted.
	const reasoning = facts.reasoning ?? (usage.reasoning || undefined);
	return { output: usage.output + (facts.outputExcludesReasoning ? (reasoning ?? 0) : 0), reasoning };
}

/** Splits billed tokens into those whose text was streamed and those that were hidden. */
export function splitTokens(trace: ResponseTrace): {
	visible: number;
	hidden: number;
	thinkingShown: boolean;
	/** True when the split is a guess from text length. */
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
	// No reasoning count, yet far more was billed than was shown.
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

	// Time the stream was silent because the model was thinking out of sight.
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
	// Goes by order, since one block's end and the next one's start can share a timestamp.
	for (const s of signals) {
		if (s.kind === "open") openAt ??= s.t;
		else if (isArrival.has(s)) closeGap(s.t);
	}
	// Still thinking when the response ended, after any visible text.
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
		const startsWithText = first !== undefined && first < opens[0]!;
		const start = startsWithText ? first : opens[0]!;
		setFirstOutput(start);
		setSpeed("boundary", output - (startsWithText ? visible * burst : 0), end - start);
		return result;
	}

	if (Number.isFinite(visibleTps)) {
		setSpeed("estimated", visibleTokens, visibleMs);
		// Hidden tokens plus the first chunk were generated before `first`.
		setFirstOutput(first! - ((hidden + visible * burst) / visibleTps) * 1000, true);
	}
	return result;
}

/** Applies a provider's own timing, unless it contradicts what the client saw. */
export function applyServerTiming(speed: Speed, trace: ResponseTrace, server: ServerTiming): Speed {
	const tokens = trace.output - (server.afterFirstToken ? 1 : 0);
	const ms = server.generationMs;
	// The server cannot have generated for longer than the whole request took.
	// The slack covers clock rounding.
	if (tokens < 1 || !(ms > 0) || ms > trace.endAt - trace.requestAt + 250) return speed;
	const client = speed.method
		? { method: speed.method, tokens: speed.tokens, ms: speed.ms }
		: undefined;
	return { ...speed, method: "server", tokens, ms, client };
}

export function measure(trace: ResponseTrace): Speed {
	const speed = measureClient(trace);
	return trace.server ? applyServerTiming(speed, trace, trace.server) : speed;
}
