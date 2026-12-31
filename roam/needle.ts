import type { LiveState } from "../src/live.ts";
import { TICK_MS } from "./contract.ts";

const WINDOW_MS = 3000;
const MIN_SPAN_MS = 750;
const EASE_MS = 600;
/** How many seconds of the usual speed a response starts with, and how long until they no longer count. */
const USUAL_SECONDS = 1.5;
const USUAL_FADES_MS = 4000;
/** Text that arrives this much faster than the model's pace, right after a wait, was held back during it. */
const RELEASE_FACTOR = 1.5;
const EASE = 1 - Math.exp(-TICK_MS / EASE_MS);

interface Point {
	readonly t: number;
	readonly tokens: number;
}

/**
 * The live speed as the gauge shows it, read once per tick. Providers hold text back and then release it at once, so
 * the time between chunks says little. This divides by all the time that passed, spreads released text over the wait
 * before it, starts from the model's usual speed, and eases towards each new value.
 */
export class Needle {
	readonly #usual: number | undefined;
	/** The tokens over time, as a line through these points. */
	#line: Point[] = [];
	/** Where the last wait began and the pace until then, while its text may still be arriving. */
	#wait: { readonly from: Point; readonly pace: number } | undefined;
	#since = 0;
	#thinking = false;
	#uncounted = true;
	#target: number | null = null;
	#shown: number | null = null;

	constructor(usual?: number) {
		this.#usual = usual;
	}

	/** The speed at `now`, with `tokens` so far; null while there is nothing to go by. */
	read(now: number, state: LiveState, tokens: number): number | null {
		if (state.phase === "waiting") return null;
		// Thinking without counts says nothing about speed, so its time must not count as slow output.
		const thinking = state.phase === "thinking";
		const uncounted = thinking && state.tokens === undefined;
		const before = this.#line.at(-1);
		if (before === undefined || (this.#uncounted && !thinking)) {
			this.#restart(now, tokens);
			this.#since = now;
			this.#target = null;
			this.#shown = null;
		} else if (thinking !== this.#thinking) {
			this.#restart(now, tokens);
		} else if (!thinking || tokens !== before.tokens) {
			this.#add({ t: now, tokens });
		}
		// Counts of hidden thinking come at irregular times, so a pause between two says nothing about speed.
		const paused = thinking && this.#line.at(-1)!.t < now;
		this.#thinking = thinking;
		this.#uncounted = uncounted;
		if (uncounted) return null;
		if (!paused) this.#target = this.#measure(now, tokens) ?? this.#target;
		if (this.#target !== null) {
			this.#shown = this.#shown === null ? this.#target : this.#shown + (this.#target - this.#shown) * EASE;
		}
		return this.#shown;
	}

	#restart(t: number, tokens: number): void {
		this.#line = [{ t, tokens }];
		this.#wait = undefined;
	}

	#measure(now: number, tokens: number): number | null {
		const start = Math.max(this.#line[0]!.t, now - WINDOW_MS);
		const span = now - start;
		const weight =
			this.#usual === undefined ? 0 : USUAL_SECONDS * Math.max(0, 1 - (now - this.#since) / USUAL_FADES_MS);
		if (weight === 0 && span < MIN_SPAN_MS) return null;
		return (tokens - this.#tokensAt(start) + (this.#usual ?? 0) * weight) / (span / 1000 + weight);
	}

	#add(point: Point): void {
		const last = this.#line.at(-1);
		if (last !== undefined && point.tokens === last.tokens) {
			if (this.#wait === undefined || last.tokens !== this.#wait.from.tokens) {
				this.#wait = { from: last, pace: Math.max(this.#shown ?? 0, this.#usual ?? 0) };
			}
		} else if (last !== undefined && this.#wait !== undefined) {
			const { from, pace } = this.#wait;
			const speed = ((point.tokens - last.tokens) / (point.t - last.t)) * 1000;
			// The text may have started late in the wait's last tick, so that tick alone doesn't tell.
			const first = last.tokens === from.tokens;
			if (pace > 0 && speed > pace * RELEASE_FACTOR) this.#line.splice(this.#line.indexOf(from) + 1);
			else if (!first) this.#wait = undefined;
		}
		this.#line.push(point);
		const kept = this.#wait?.from.t ?? point.t;
		while (this.#line.length > 1 && this.#line[1]!.t <= Math.min(kept, point.t - WINDOW_MS)) this.#line.shift();
	}

	#tokensAt(t: number): number {
		const next = this.#line.findIndex((point) => point.t >= t);
		const to = this.#line[next]!;
		const from = this.#line[next - 1];
		return from === undefined
			? to.tokens
			: from.tokens + ((to.tokens - from.tokens) * (t - from.t)) / (to.t - from.t);
	}
}
