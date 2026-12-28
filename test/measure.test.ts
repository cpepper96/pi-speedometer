import assert from "node:assert/strict";
import { test } from "node:test";
import { type Method, measure, type Speed, tps } from "../src/measure.ts";
import { readUpdate, type TimedSignal } from "../src/signals.ts";
import { anthropic, completions, type Event, play, responses, type StreamOptions } from "./streams.ts";

const near = (actual: number | undefined, expected: number, what: string) =>
	assert.ok(
		actual !== undefined && Math.abs(actual - expected) <= expected * 0.02,
		`${what}: got ${actual}, wanted ${expected}`,
	);

function check(speed: Speed, method: Method, expectedTps: number, what = "tok/s") {
	assert.equal(speed.method, method, what);
	near(tps(speed), expectedTps, what);
}

const streams: [name: string, api: string, method: Method, events: (o: StreamOptions) => Event[], o: StreamOptions][] = [
	["visible text", "openai-completions", "streamed", completions, {}],
	["large chunks", "openai-completions", "streamed", completions, { visible: 100, chunk: 20 }],
	["visible reasoning", "openai-completions", "streamed", (o) => completions({ ...o, showReasoning: true }), { reasoning: 600 }],
	["hidden reasoning, count only", "openai-completions", "estimated", completions, { reasoning: 600 }],
	["hidden reasoning, no count", "openai-completions", "estimated", (o) => completions({ ...o, noCount: true }), { reasoning: 600 }],
	["hidden reasoning, start signal", "openai-responses", "boundary", responses, { reasoning: 600 }],
	["several hidden blocks", "openai-responses", "boundary", (o) => responses({ ...o, rounds: 4 }), { reasoning: 800, visible: 400 }],
	["start signal sent too late", "openai-responses", "estimated", (o) => responses({ ...o, openLate: true }), { reasoning: 600 }],
	["visible reasoning from a Responses API", "openai-responses", "streamed", (o) => responses({ ...o, showReasoning: true }), { reasoning: 600 }],
	["Anthropic summary after thinking", "anthropic-messages", "boundary", anthropic, { reasoning: 600 }],
];

test("measures a 100 tok/s provider at 100 tok/s, however it streams", () => {
	for (const [name, api, method, events, o] of streams) {
		const { speed } = play(api, o, events(o));
		check(speed, method, 100, name);
		const firstChunkMs = method === "streamed" && api !== "openai-responses" ? (o.chunk ?? 1) * 10 : 0;
		near(speed.firstOutputMs, 500 + firstChunkMs, `${name}, first output`);
	}
});

test("tool calls count as output", () => {
	const formats: Record<string, (json: string) => object> = {
		"openai-completions": (json) => ({ choices: [{ delta: { tool_calls: [{ function: { arguments: json } }] } }] }),
		"openai-responses": (delta) => ({ type: "response.function_call_arguments.delta", delta }),
		"anthropic-messages": (json) => ({ type: "content_block_delta", delta: { type: "input_json_delta", partial_json: json } }),
	};
	for (const [api, call] of Object.entries(formats)) {
		const events = Array.from({ length: 200 }, (_, i): Event => [510 + i * 10, call("word")]);
		const { speed } = play(api, {}, events);
		check(speed, "streamed", 100, api);
		near(speed.ttftMs, 510, `${api}, ttft`);
	}
});

const contentAt = (t: number, channel: "text" | "thinking", latin = 4): TimedSignal => ({
	kind: "content", channel, size: { latin, cjk: 0 }, t,
});
const tokens = (n: number, make: (i: number) => TimedSignal) => Array.from({ length: n }, (_, i) => make(i + 1));

test("counts thinking that runs to the end of the response", () => {
	const signals = [...tokens(200, (i) => contentAt(500 + i * 10, "text")), { kind: "open", t: 2500 } as const];
	check(measure({ requestAt: 0, endAt: 8500, signals, output: 800, reasoning: 600 }), "boundary", 100);
});

test("text before thinking that lands in one big chunk is not counted against the clock", () => {
	const signals = [
		contentAt(1000, "text", 200),
		{ kind: "open", t: 1000 } as const,
		...tokens(150, (i) => contentAt(7000 + i * 10, "text")),
	];
	check(measure({ requestAt: 0, endAt: 8500, signals, output: 800, reasoning: 600 }), "boundary", 100);
});

test("reasoning in short tokens, such as digits, still counts as visible", () => {
	const signals = tokens(800, (i) => contentAt(500 + i * 10, i <= 600 ? "thinking" : "text", 2));
	const speed = measure({ requestAt: 0, endAt: 8500, signals, output: 800, reasoning: 600 });
	check(speed, "streamed", 100);
	near(speed.ttftMs, 6510, "ttft, which waits for the answer");
});

test("a summary almost as long as a short thought is still a summary", () => {
	const o = { reasoning: 80, visible: 100 };
	const events = anthropic({ ...o, summary: "x".repeat(200) });
	check(play("anthropic-messages", o, events, { thinkingIsSummary: true }).speed, "boundary", 100);
});

test("does not time thinking from Gemini's thinking_start, which arrives late", () => {
	const update = (t: number, type: string, delta?: string) =>
		readUpdate("google-generative-ai", { type, delta }).map((s) => ({ ...s, t }));
	const signals = [
		...update(5500, "thinking_start"),
		...update(5500, "thinking_delta", "Considering."),
		...tokens(300, (i) => update(10_500 + i * 10, "text_delta", "word")[0]!),
	];
	check(measure({ requestAt: 0, endAt: 13_500, signals, output: 1300, reasoning: 1000 }), "estimated", 100);
});

test("gives no speed when there is too little to time", () => {
	const short = play("openai-completions", { visible: 20 }, completions({ visible: 20 })).speed;
	assert.equal(short.method, undefined);
	near(short.ttftMs, 510, "ttft");
	assert.equal(play("openai-completions", { chunk: 200 }, completions({ chunk: 200 })).speed.method, undefined);
});

test("a retried request keeps its speed but not a wait that includes the failure", () => {
	const { speed } = play("openai-completions", {}, completions(), { retried: true });
	check(speed, "streamed", 100);
	assert.equal(speed.ttftMs, undefined);
	assert.equal(speed.firstOutputMs, undefined);
});

test("prefers the provider's own timing in each format providers use", () => {
	const formats: Record<string, object> = {
		"Groq usage": { usage: { completion_tokens: 200, prompt_tokens: 9, completion_time: 1.6 } },
		"Groq x_groq": { x_groq: { usage: { completion_time: 1.6 } } },
		Cerebras: { time_info: { completion_time: 1.6, prompt_time: 0.1, queue_time: 0.01 } },
		vLLM: { metrics: { generation_time_ms: 1592 } },
		"llama.cpp": { timings: { predicted_ms: 1600, prompt_ms: 100 } },
		SambaNova: { usage: { completion_tokens: 200, completion_tokens_after_first_per_sec: 125 } },
		Fireworks: { perf_metrics: { "server-time-to-first-token": "0.4", "server-processing-time": "1.992" } },
	};
	for (const [name, final] of Object.entries(formats)) {
		const { speed } = play("openai-completions", {}, completions({ final }));
		check(speed, "server", 125, name);
		near(tps(speed.client!), 100, `${name}, seen by the client`);
	}
});

test("ignores a provider timing longer than the whole request", () => {
	const { speed } = play("openai-completions", {}, completions({ final: { time_info: { completion_time: 60 } } }));
	check(speed, "streamed", 100);
});
