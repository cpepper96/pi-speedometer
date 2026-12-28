/** Runs the whole extension against a stand-in for pi, on a virtual clock. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.HOME = mkdtempSync(join(tmpdir(), "pi-speedometer-")); // keep the real settings out of it
let clock = 0;
Object.defineProperty(performance, "now", { value: () => clock });
const { default: extension } = await import("../extensions/pi-speedometer.ts");

const model = { provider: "anthropic", api: "anthropic-messages", id: "claude-opus-5-6", baseUrl: "https://api.anthropic.com" };
const request = { payload: { thinking: { type: "adaptive" }, max_tokens: 8000 } };

function load() {
	const handlers = new Map<string, (event: object, ctx: object) => unknown>();
	const notes: string[] = [];
	let command: (args: string, ctx: object) => Promise<void>;
	const ui = { notify: (text: string) => notes.push(text), setStatus() {}, theme: { fg: (_: string, s: string) => s } };
	extension({
		on: (name: string, handler: never) => handlers.set(name, handler),
		registerCommand: (_: string, c: { handler: typeof command }) => (command = c.handler),
	} as never);
	const emit = (name: string, event: object = {}) => handlers.get(name)!(event, { hasUI: false, model, ui });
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
	return { emit, raw, text, end, start, speed };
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
		pi.emit("before_provider_request", { payload: { ...request.payload, max_tokens: 1 } });
		pi.emit("after_provider_response", { status: 200, headers: {} });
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
