import assert from "node:assert/strict";
import { test } from "node:test";
import { applyServerTiming, type Method, measure, type Speed, tps } from "../src/measure.ts";
import { readRaw, readUpdate, type TimedSignal } from "../src/signals.ts";
import { anthropic, completions, play, responses, type StreamOptions } from "./streams.ts";

const near = (actual: number | undefined, expected: number, share: number, what: string) =>
	assert.ok(
		actual !== undefined && Math.abs(actual - expected) <= expected * share,
		`${what}: got ${actual}, wanted ${expected} ±${share * 100}%`,
	);

function check(speed: Speed, method: Method, expectedTps: number, share = 0.02) {
	assert.equal(speed.method, method);
	near(tps(speed), expectedTps, share, "tok/s");
}

const cases: [name: string, api: string, method: Method, events: (o: StreamOptions) => [number, unknown][], options: StreamOptions][] = [
	["visible text", "openai-completions", "streamed", completions, {}],
	["large chunks", "openai-completions", "streamed", completions, { visible: 100, chunk: 20 }],
	["visible reasoning", "openai-completions", "streamed", (o) => completions({ ...o, showReasoning: true }), { reasoning: 600 }],
	["hidden reasoning, count only", "openai-completions", "estimated", completions, { reasoning: 600 }],
	["hidden reasoning, OpenAI start signal", "openai-responses", "boundary", responses, { reasoning: 600 }],
	["several hidden reasoning blocks", "openai-responses", "boundary", (o) => responses({ ...o, rounds: 4 }), { reasoning: 800, visible: 400 }],
	["start signal sent too late", "openai-responses", "estimated", (o) => responses({ ...o, openLate: true }), { reasoning: 600 }],
	["Anthropic late summary", "anthropic-messages", "boundary", anthropic, { reasoning: 600 }],
	["Anthropic live counts", "anthropic-messages", "boundary", (o) => anthropic({ ...o, counts: true }), { reasoning: 600 }],
];

for (const [name, api, method, events, base] of cases) {
	for (const speed of [30, 100, 400]) {
		test(`${name} at ${speed} tok/s`, () => {
			const o = { ...base, tps: speed };
			const result = play(api, o, events(o)).speed;
			check(result, method, speed);
			// With visible text, the first token is seen when its chunk lands.
			const wait = method === "streamed" ? ((base.chunk ?? 1) / speed) * 1000 : 0;
			near(result.firstOutputMs, 500 + wait, 0.08, "first output");
		});
	}
	test(`${name} survives 20ms of jitter`, () => {
		const o = { ...base, jitterMs: 20 };
		check(play(api, o, events(o)).speed, method, 100, 0.03);
	});
	test(`${name} measures the same from a recording`, () => {
		const live = play(api, base, events(base)).speed;
		assert.deepEqual(play(api, { ...base, recorded: true }, events(base)).speed, live);
	});
}

test("hidden reasoning with no count at all is still flagged as an estimate", () => {
	const o = { reasoning: 600 };
	check(play("openai-completions", o, completions({ ...o, noCount: true })).speed, "estimated", 100);
});

test("counts thinking that runs to the end of the response", () => {
	const signals: TimedSignal[] = [];
	for (let i = 1; i <= 200; i++) {
		signals.push({ kind: "content", channel: "text", size: { latin: 4, cjk: 0 }, t: 500 + i * 10 });
	}
	signals.push({ kind: "open", t: 2500 });
	check(measure({ requestAt: 0, endAt: 8500, signals, output: 800, reasoning: 600 }), "boundary", 100);
});

test("a reply too short to time gets no speed, but keeps its ttft", () => {
	const { speed } = play("openai-completions", { visible: 20 }, completions({ visible: 20 }));
	assert.equal(speed.method, undefined);
	near(speed.ttftMs, 510, 0.01, "ttft");
});

test("a reply delivered in one burst gets no speed", () => {
	const { speed } = play("openai-completions", { chunk: 200 }, completions({ chunk: 200 }));
	assert.equal(speed.method, undefined);
});

test("a failed attempt first leaves speed intact but drops ttft", () => {
	const { speed } = play("openai-completions", {}, completions(), { retried: true });
	check(speed, "streamed", 100);
	assert.equal(speed.ttftMs, undefined);
	assert.equal(speed.firstOutputMs, undefined);
});

test("Pi's normalized events work when raw events are missing", () => {
	const at = (t: number, type: string, delta?: string): TimedSignal[] =>
		readUpdate("openai-responses", { type, delta }).map((s) => ({ ...s, t }));
	const signals = [...at(500, "thinking_start"), ...at(6500, "thinking_delta", "Summary.")];
	for (let i = 1; i <= 200; i++) signals.push(...at(6500 + i * 10, "text_delta", "word"));
	check(measure({ requestAt: 0, endAt: 8500, signals, output: 800, reasoning: 600 }), "boundary", 100);
});

const server: [name: string, final: object, expected: number][] = [
	["Groq usage", { usage: { completion_tokens: 200, prompt_tokens: 9, completion_time: 1.6 } }, 125],
	["Groq x_groq", { x_groq: { usage: { completion_time: 1.6 } } }, 125],
	["Cerebras", { time_info: { completion_time: 1.6, prompt_time: 0.1, queue_time: 0.01 } }, 125],
	["vLLM", { metrics: { generation_time_ms: 1592 } }, 125],
	["llama.cpp", { timings: { predicted_ms: 1600, prompt_ms: 100 } }, 125],
	["SambaNova", { usage: { completion_tokens: 200, completion_tokens_after_first_per_sec: 125 } }, 125],
	["Fireworks", { perf_metrics: { "server-time-to-first-token": "0.4", "server-processing-time": "1.992" } }, 125],
];
for (const [name, final, expected] of server) {
	test(`uses ${name} timings and keeps the client's own`, () => {
		const { speed } = play("openai-completions", {}, completions({ final }));
		check(speed, "server", expected, 0.001);
		near(tps(speed.client!), 100, 0.02, "client tok/s");
	});
}

test("ignores server timings longer than the whole request", () => {
	const { speed } = play("openai-completions", {}, completions({ final: { time_info: { completion_time: 60 } } }));
	check(speed, "streamed", 100);
});

test("a server timing can rescue a reply too short for the client to time", () => {
	const { trace, speed } = play("openai-completions", { visible: 20 }, completions({ visible: 20 }));
	check(applyServerTiming(speed, trace, { generationMs: 200 }), "server", 100);
});

test("spots output counts that leave reasoning out", () => {
	const usage = (total_tokens: number) => ({
		usage: { prompt_tokens: 10, completion_tokens: 200, total_tokens, completion_tokens_details: { reasoning_tokens: 600 } },
	});
	assert.equal(play("openai-completions", {}, completions({ final: usage(810) })).facts.outputExcludesReasoning, true);
	assert.equal(play("openai-completions", {}, completions({ final: usage(210) })).facts.outputExcludesReasoning, false);
});

test("does not trust Gemini's thinking_start, which arrives with the first summary", () => {
	for (const summaryAt of [2500, 5500, 8500]) {
		const at = (t: number, type: string, delta?: string): TimedSignal[] =>
			readUpdate("google-generative-ai", { type, delta }).map((s) => ({ ...s, t }));
		const signals = [...at(summaryAt, "thinking_start"), ...at(summaryAt, "thinking_delta", "Considering.")];
		for (let i = 1; i <= 300; i++) signals.push(...at(10_500 + i * 10, "text_delta", "word"));
		check(measure({ requestAt: 0, endAt: 13_500, signals, output: 1300, reasoning: 1000 }), "estimated", 100);
	}
});

test("a summary almost as long as a short thought is still a summary", () => {
	const o = { reasoning: 80, visible: 100 };
	const { trace } = play("anthropic-messages", o, anthropic({ ...o, summary: "x".repeat(200) }));
	check(measure({ ...trace, thinkingIsSummary: true }), "boundary", 100);
});

test("visible reasoning with few characters per token still counts as visible", () => {
	const signals: TimedSignal[] = [];
	for (let i = 1; i <= 800; i++) {
		signals.push({ kind: "content", channel: i <= 600 ? "thinking" : "text", size: { latin: 2, cjk: 0 }, t: 500 + i * 10 });
	}
	check(measure({ requestAt: 0, endAt: 8500, signals, output: 800, reasoning: 600 }), "streamed", 100);
});

test("sees tool calls that have no arguments", () => {
	const claude = { type: "content_block_start", content_block: { type: "tool_use", name: "list", input: {} } };
	const openai = { type: "response.output_item.added", item: { type: "function_call", name: "list" } };
	const grammar = { choices: [{ delta: { tool_calls: [{ custom: { name: "list", input: "abc" } }] } }] };
	assert.equal(readRaw("anthropic-messages", claude)!.signals.length, 1);
	assert.equal(readRaw("openai-responses", openai)!.signals.length, 1);
	assert.equal(readRaw("openai-completions", grammar)!.signals.length, 2);
	assert.equal(readUpdate("bedrock-converse-stream", { type: "toolcall_start" }).length, 1);
});
