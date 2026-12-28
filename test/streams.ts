/**
 * Fake provider streams with a known true speed, on a virtual clock.
 * Token n finishes generating at `prefillMs + n / tps`.
 */
import { measure, type ResponseTrace } from "../src/measure.ts";
import { redact } from "../src/recorder.ts";
import { type RawFacts, readRaw, type TimedSignal } from "../src/signals.ts";

export interface StreamOptions {
	tps?: number;
	prefillMs?: number;
	visible?: number;
	reasoning?: number;
	/** Tokens per chunk. */
	chunk?: number;
	/** Adds up to this much random delay to each arrival. */
	jitterMs?: number;
	/** Feed events through the recorder first, as a replayed recording would be. */
	recorded?: boolean;
}

type Event = [t: number, data: unknown];
const WORD = "word"; // 4 characters, 1 token

const settings = (o: StreamOptions) => ({
	tps: 100, prefillMs: 500, visible: 200, reasoning: 0, chunk: 1, jitterMs: 0, ...o,
});

/** Same sequence every run, so a failure is reproducible. */
function random() {
	let seed = 42;
	return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

export function play(api: string, o: StreamOptions, events: Event[], extra: Partial<ResponseTrace> = {}) {
	const { visible, reasoning, jitterMs, recorded } = settings(o);
	const rnd = random();
	const signals: TimedSignal[] = [];
	const facts: Partial<RawFacts> = {};
	let clock = 0;
	for (const [at, data] of events) {
		clock = Math.max(clock, at + rnd() * jitterMs);
		const { signals: found, ...rest } = readRaw(api, recorded ? redact(data) : data)!;
		for (const [k, v] of Object.entries(rest)) if (v !== undefined) Object.assign(facts, { [k]: v });
		signals.push(...found.map((s) => ({ ...s, t: clock })));
	}
	const trace: ResponseTrace = {
		requestAt: 0,
		endAt: clock,
		signals,
		output: visible + reasoning,
		reasoning: facts.reasoning,
		server: facts.server,
		...extra,
	};
	return { trace, facts, speed: measure(trace) };
}

/** Chunks of `n` tokens starting after `offset` tokens have been generated. */
function chunks(o: StreamOptions, offset: number, n: number, make: (text: string) => unknown): Event[] {
	const { tps, prefillMs, chunk } = settings(o);
	const events: Event[] = [];
	for (let done = 0; done < n; ) {
		const size = Math.min(chunk, n - done);
		done += size;
		events.push([prefillMs + ((offset + done) / tps) * 1000, make(WORD.repeat(size))]);
	}
	return events;
}

const timeOf = (o: StreamOptions, tokens: number) =>
	settings(o).prefillMs + (tokens / settings(o).tps) * 1000;

export function completions(o: StreamOptions & { showReasoning?: boolean; final?: object; noCount?: boolean } = {}): Event[] {
	const { visible, reasoning } = settings(o);
	const say = (field: string) => (text: string) => ({ choices: [{ delta: { [field]: text } }] });
	return [
		...(o.showReasoning ? chunks(o, 0, reasoning, say("reasoning_content")) : []),
		...chunks(o, reasoning, visible, say("content")),
		[
			timeOf(o, reasoning + visible),
			{
				choices: [],
				usage: {
					prompt_tokens: 1000,
					completion_tokens: reasoning + visible,
					...(o.noCount ? {} : { completion_tokens_details: { reasoning_tokens: reasoning } }),
				},
				...o.final,
			},
		],
	];
}

export function responses(o: StreamOptions & { rounds?: number; openLate?: boolean } = {}): Event[] {
	const { visible, reasoning } = settings(o);
	const rounds = o.rounds ?? 1;
	const events: Event[] = [];
	let done = 0;
	for (let i = 0; i < rounds; i++) {
		const opened = o.openLate ? done + reasoning / rounds : done;
		events.push([timeOf(o, opened), { type: "response.output_item.added", item: { type: "reasoning" } }]);
		done += reasoning / rounds;
		events.push(
			...chunks(o, done, visible / rounds, (delta) => ({ type: "response.output_text.delta", delta })),
		);
		done += visible / rounds;
	}
	events.push([
		timeOf(o, done),
		{
			type: "response.completed",
			response: { usage: { output_tokens: done, output_tokens_details: { reasoning_tokens: reasoning } } },
		},
	]);
	return events;
}

export function anthropic(o: StreamOptions & { counts?: boolean; summary?: string } = {}): Event[] {
	const { visible, reasoning } = settings(o);
	const delta = (d: object) => ({ type: "content_block_delta", delta: d });
	const events: Event[] = [
		[timeOf(o, 0), { type: "content_block_start", content_block: { type: "thinking", thinking: "" } }],
	];
	for (let n = 100; o.counts && n <= reasoning; n += 100) {
		events.push([timeOf(o, n), delta({ type: "thinking_delta", thinking: "", estimated_tokens: 100 })]);
	}
	events.push(
		// The summary lands only once thinking is over.
		[timeOf(o, reasoning), delta({ type: "thinking_delta", thinking: o.summary ?? "A short summary." })],
		...chunks(o, reasoning, visible, (text) => delta({ type: "text_delta", text })),
		[
			timeOf(o, reasoning + visible),
			{
				type: "message_delta",
				usage: { output_tokens: reasoning + visible, output_tokens_details: { thinking_tokens: reasoning } },
			},
		],
	);
	return events;
}
