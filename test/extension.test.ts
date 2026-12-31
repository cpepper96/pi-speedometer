/** Runs the whole extension against a stand-in for pi, on a virtual clock. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";

process.env.HOME = mkdtempSync(join(tmpdir(), "pi-speedometer-")); // keep the real settings out of it
let clock = 0;
Object.defineProperty(performance, "now", { value: () => clock });
const { default: extension } = await import("../extensions/pi-speedometer.ts");

const claude = { provider: "anthropic", api: "anthropic-messages", id: "claude-opus-5-6", baseUrl: "https://api.anthropic.com" };
const request = { payload: { thinking: { type: "adaptive" }, max_tokens: 8000 } };

function load(model: Record<string, string> = claude, hasUI = false) {
	const handlers = new Map<string, (event: object, ctx: object) => unknown>();
	const notes: string[] = [];
	let status: string | undefined;
	let command: (args: string, ctx: object) => Promise<void>;
	const ui = { notify: (text: string) => notes.push(text), setStatus: (_: string, text?: string) => (status = text), theme: { fg: (_: string, s: string) => s } };
	extension({
		on: (name: string, handler: never) => handlers.set(name, handler),
		registerCommand: (_: string, c: { handler: typeof command }) => (command = c.handler),
	} as never);
	const emit = (name: string, event: object = {}) => handlers.get(name)!(event, { hasUI, model, ui });
	const raw = (data: object) => emit("provider_stream_event", { ...model, model: model.id, data });
	const text = (delta: string) => {
		raw({ type: "content_block_delta", delta: { type: "text_delta", text: delta } });
		emit("message_update", { message: { role: "assistant", api: model.api }, assistantMessageEvent: { type: "text_delta", delta } });
	};
	const end = (output: number, over: object = {}) =>
		emit("message_end", {
			message: {
				role: "assistant", ...model, model: model.id, stopReason: "stop",
				usage: { input: 1, output, cacheRead: 0, cacheWrite: 0, reasoning: 0 }, ...over,
			},
		});
	const start = async () => {
		clock = 0;
		await emit("turn_start");
		return emit("before_provider_request", request) as { betas?: string[] } | undefined;
	};
	const speed = async () => {
		await command("", { hasUI: true, ui });
		return notes.at(-1)!;
	};
	return { emit, raw, text, end, start, speed, status: () => status };
}

test("cache warming during a response does not change its speed", async () => {
	const pi = load();
	await pi.start();
	pi.emit("after_provider_response", { status: 200, headers: {} });
	for (let i = 1; i <= 3000; i++) {
		clock = 500 + i * 100;
		pi.text("word".repeat(10));
		if (i !== 2700) continue;
		// The warmer's own request and stream arrive through the same hooks.
		const warming = pi.emit("before_provider_request", { payload: { ...request.payload, max_tokens: 1 } });
		assert.ok((warming as { betas?: string[] }).betas, "the warmed cache only matches a request with the same settings");
		pi.emit("after_provider_response", { status: 500, headers: {} });
		pi.raw({ type: "content_block_start", content_block: { type: "thinking", thinking: "" } });
		pi.raw({ type: "message_delta", usage: { output_tokens: 1, output_tokens_details: { thinking_tokens: 1 } } });
	}
	await pi.end(30_000);
	assert.match(await pi.speed(), /^ {2}100\.0 tok\/s  ttft 600ms .*measured\]/m);
});

test("a rejected setting is dropped, but unrelated failures leave it on", async () => {
	const pi = load();
	const failure = (errorMessage: string) => pi.end(0, { stopReason: "error", errorMessage });
	assert.ok((await pi.start())?.betas);
	pi.emit("after_provider_response", { status: 400, headers: {} });
	await failure("400 prompt is too long");
	assert.ok((await pi.start())?.betas);
	pi.emit("after_provider_response", { status: 400, headers: {} });
	await failure("400 Unexpected value(s) `thinking-token-count-2026-05-13` for the `anthropic-beta` header");
	assert.equal(await pi.start(), undefined);
});

test("adds reasoning back when a provider leaves it out of the output count", async () => {
	const pi = load({ provider: "x", api: "openai-completions", id: "m", baseUrl: "https://example.com" });
	await pi.start();
	const say = (field: string) => pi.raw({ choices: [{ delta: { [field]: "word" } }] });
	for (let i = 1; i <= 800; i++) {
		clock = 500 + i * 10;
		say(i <= 600 ? "reasoning_content" : "content");
	}
	pi.raw({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 200, total_tokens: 810, completion_tokens_details: { reasoning_tokens: 600 } } });
	await pi.end(200);
	assert.match(await pi.speed(), /^ {2}100\.0 tok\/s .*; measured\]/m);
});

test("the live speed counts each token once, though pi reports it twice", async () => {
	mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
	const pi = load(claude, true);
	await pi.start();
	for (let i = 1; i <= 200; i++) {
		clock = 500 + i * 10;
		pi.text("word");
	}
	mock.timers.tick(250);
	assert.match(pi.status()!, /~100\.0 tok\/s$/);
	await pi.end(200);
	mock.timers.reset();
});

test("ttft runs from the last request sent, and is left out after a failed attempt", async () => {
	const reply = async (pi: ReturnType<typeof load>) => {
		for (let i = 1; i <= 200; i++) {
			clock = 5500 + i * 10;
			pi.text("word");
		}
		await pi.end(200);
		return pi.speed();
	};
	const resent = load();
	await resent.start();
	clock = 5000;
	resent.emit("before_provider_request", request);
	assert.match(await reply(resent), /100\.0 tok\/s  ttft 510ms/);

	const retried = load();
	await retried.start();
	retried.emit("after_provider_response", { status: 500, headers: {} });
	assert.match(await reply(retried), /100\.0 tok\/s  \[/);
});

test("uses pi's reasoning count for providers whose raw events it cannot read", async () => {
	const pi = load({ provider: "google", api: "google-generative-ai", id: "gemini", baseUrl: "https://example.com" });
	await pi.start();
	for (let i = 1; i <= 200; i++) {
		clock = 2000 + i * 10;
		pi.emit("message_update", {
			message: { role: "assistant", api: "google-generative-ai" },
			assistantMessageEvent: { type: "text_delta", delta: "word" },
		});
	}
	await pi.end(350, { usage: { input: 1, output: 350, cacheRead: 0, cacheWrite: 0, reasoning: 150 } });
	assert.match(await pi.speed(), /~100\.0 tok\/s .*estimated/);
});

test("a GPT summary of a short thought is not taken for the thought itself", async () => {
	for (const [id, shown] of [["openai/gpt-5.6", /~100\.0 tok\/s .*estimated/], ["openai/gpt-oss-120b", /[^~]100\.0 tok\/s .*; measured\]/]] as const) {
		const pi = load({ provider: "x", api: "openai-completions", id, baseUrl: "https://example.com" });
		await pi.start();
		const say = (at: number, delta: object) => {
			clock = at;
			pi.raw({ choices: [{ delta }] });
		};
		if (id.includes("oss")) for (let i = 1; i <= 128; i++) say(500 + i * 10, { reasoning: "word" });
		else say(1780, { reasoning: "x".repeat(300) });
		for (let i = 1; i <= 200; i++) say(1780 + i * 10, { content: "word" });
		await pi.end(328, { usage: { input: 1, output: 328, cacheRead: 0, cacheWrite: 0, reasoning: 128 } });
		assert.match(await pi.speed(), shown);
	}
});
