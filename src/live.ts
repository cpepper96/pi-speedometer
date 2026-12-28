/** Live speed while a response streams. Always an estimate. */
import type { Signal, TimedSignal } from "./signals.ts";
import { type ResponseTrace, splitTokens } from "./measure.ts";
import { estimateByClass, type TokenClass } from "./text.ts";

const WINDOW_MS = 2000;
const MIN_SPAN_MS = 300;
/** Silence longer than this is a stall, not a gap between chunks. */
const STALL_MS = 1500;
const BLEND = 0.5;
const DOMINANT_SHARE = 0.7;

/** What earlier responses from one provider and model taught us. */
export interface Calibration {
	/** Multiplies the rough token estimate for each kind of text. */
	factor: Record<TokenClass, number>;
	/** The kinds of text whose factor was learned, not assumed. */
	learned: Record<TokenClass, boolean>;
	/** Thinking text is a summary, so its length cannot give a live speed. */
	thinkingIsSummary: boolean;
	/** The model is known to summarize, so one long summary must not change that. */
	readonly alwaysSummarizes: boolean;
}

export const newCalibration = (alwaysSummarizes: boolean): Calibration => ({
	factor: { prose: 1, cjk: 1, tool: 1 },
	learned: { prose: false, cjk: false, tool: false },
	thinkingIsSummary: alwaysSummarizes,
	alwaysSummarizes,
});

// These only ever show summaries of their thinking. Other models start as "real
// tokens" and are corrected after the first response that reports a reasoning count.
const alwaysSummarizes = (model: string) => /claude|gemini/i.test(model);

/** What was learned about each provider and model. */
export class Calibrations {
	private readonly known: Map<string, Calibration>;

	/** `saved`: what `entries()` gave earlier. */
	constructor(saved: Iterable<readonly [string, Calibration]> = []) {
		this.known = new Map(saved);
	}

	entries(): [string, Calibration][] {
		return [...this.known];
	}

	of(provider: string, model: string): Calibration {
		const key = `${provider}/${model}`;
		let cal = this.known.get(key);
		if (!cal) {
			cal = newCalibration(alwaysSummarizes(model));
			this.known.set(key, cal);
		}
		return cal;
	}
}

/** Corrects the estimates using the exact counts from a finished response. */
export function learn(cal: Calibration, trace: ResponseTrace): void {
	const { visible, thinkingShown, guessed } = splitTokens(trace);
	const showedThinking = trace.signals.some((s) => s.kind === "content" && s.channel === "thinking");
	if (showedThinking && trace.reasoning && !cal.alwaysSummarizes) cal.thinkingIsSummary = !thinkingShown;
	if (guessed || visible <= 0) return;

	const estimate: Record<TokenClass, number> = { prose: 0, cjk: 0, tool: 0 };
	for (const s of trace.signals) {
		if (s.kind !== "content" || s.channel === "summary") continue;
		if (s.channel === "thinking" && !thinkingShown) continue;
		for (const [cls, n] of Object.entries(estimateByClass(s.size, s.channel === "tool"))) {
			estimate[cls as TokenClass] += n;
		}
	}
	const classes = Object.keys(estimate) as TokenClass[];
	const total = classes.reduce((a, c) => a + estimate[c], 0);
	const main = classes.find((c) => estimate[c] >= total * DOMINANT_SHARE);
	// A mixed response gives one total for several unknowns, so skip it.
	if (!main || total < 20) return;
	const others = classes.reduce((a, c) => (c === main ? a : a + estimate[c] * cal.factor[c]), 0);
	const factor = (visible - others) / estimate[main];
	if (factor <= 0.2 || factor >= 5) return;
	// The first exact count beats the general guess; later ones only refine it.
	cal.factor[main] += (factor - cal.factor[main]) * (cal.learned[main] ? BLEND : 1);
	cal.learned[main] = true;
}

export type LiveState =
	| { phase: "waiting" }
	| { phase: "thinking"; ms: number; tokens?: number; tps?: number }
	| { phase: "output"; tps?: number }
	| { phase: "stalled"; ms: number };

export class LiveMeter {
	private window: { t: number; tokens: number }[] = [];
	private thinkingSince: number | undefined;
	private hiddenTokens = 0;
	private lastHiddenAt = 0;
	private started = false;
	private readonly cal: Calibration;
	/** Time spent on visible output before `outputSince`, thinking left out. */
	private outputMs = 0;
	private outputSince: number | undefined;
	private lastOutputAt = 0;
	private outputTokens = 0;

	constructor(cal: Calibration) {
		this.cal = cal;
	}

	add(signal: TimedSignal): void {
		const { t } = signal;
		if (signal.kind === "open") {
			this.beginThinking(t);
			return;
		}
		if (signal.kind === "hidden") {
			this.beginThinking(t);
			this.hiddenTokens += signal.tokens;
			this.lastHiddenAt = t;
			return;
		}
		if (this.isUncountable(signal)) {
			this.beginThinking(t);
			return;
		}
		this.started = true;
		this.thinkingSince = undefined;
		let tokens = 0;
		for (const [cls, n] of Object.entries(estimateByClass(signal.size, signal.channel === "tool"))) {
			tokens += n * this.cal.factor[cls as TokenClass];
		}
		if (this.outputSince === undefined) this.outputSince = t;
		else this.outputTokens += tokens;
		this.lastOutputAt = t;
		this.window.push({ t, tokens });
		while (this.window[0]!.t < t - WINDOW_MS) this.window.shift();
	}

	state(now: number): LiveState {
		if (this.thinkingSince !== undefined) {
			const state: LiveState = { phase: "thinking", ms: now - this.thinkingSince };
			if (this.hiddenTokens > 0) {
				state.tokens = this.hiddenTokens;
				const span = this.lastHiddenAt - this.thinkingSince;
				if (span >= MIN_SPAN_MS) state.tps = this.hiddenTokens / (span / 1000);
			}
			return state;
		}
		if (!this.started) return { phase: "waiting" };
		const silence = now - this.window.at(-1)!.t;
		if (silence > STALL_MS) return { phase: "stalled", ms: silence };
		const span = this.window.at(-1)!.t - this.window[0]!.t;
		if (span < MIN_SPAN_MS) return { phase: "output" };
		const start = this.window[0]!.t;
		const tokens = this.window.reduce((a, e) => (e.t > start ? a + e.tokens : a), 0);
		return { phase: "output", tps: tokens / (span / 1000) };
	}

	/** Visible output so far, first chunks left out, and the time it took. */
	progress(): { tokens: number; ms: number } {
		const running = this.outputSince === undefined ? 0 : this.lastOutputAt - this.outputSince;
		return { tokens: this.outputTokens, ms: this.outputMs + running };
	}

	private isUncountable(signal: Signal & { kind: "content" }): boolean {
		return signal.channel === "summary" || (signal.channel === "thinking" && this.cal.thinkingIsSummary);
	}

	private beginThinking(t: number): void {
		if (this.thinkingSince !== undefined) return;
		this.started = true;
		this.thinkingSince = t;
		if (this.outputSince !== undefined) this.outputMs += this.lastOutputAt - this.outputSince;
		this.outputSince = undefined;
		this.hiddenTokens = 0;
		this.window = [];
	}
}
