import assert from "node:assert/strict";
import { test } from "node:test";
import { addExtras, canLookUp, lookUpGeneration, supportsExtras, THINKING_TOKEN_COUNT_BETA } from "../src/extras.ts";
import { redact } from "../src/recorder.ts";

const SECRET = "hunter2";

test("recordings keep structure and numbers but no text", () => {
	const events = [
		{ id: SECRET, choices: [{ delta: { content: SECRET, tool_calls: [{ function: { name: SECRET, arguments: `{"p":"${SECRET}"}` } }] }, finish_reason: SECRET + " x" }] },
		{ type: "content_block_start", content_block: { type: "tool_use", name: SECRET, input: { [SECRET]: 7 } } },
		{ type: "response.created", response: { instructions: SECRET, tools: [{ [SECRET]: SECRET }], metadata: { [SECRET]: SECRET } } },
		{ candidates: [{ content: { parts: [{ functionCall: { name: SECRET, args: { [SECRET]: SECRET } } }, { text: SECRET }] } }] },
		{ [`unknown`]: { [SECRET]: [SECRET] } },
	];
	for (const e of events) assert.ok(!JSON.stringify(redact(e)).includes(SECRET), JSON.stringify(redact(e)));
	assert.deepEqual(redact({ type: "content_block_delta", delta: { text: "hi 漢字", estimated_tokens: 5 } }), {
		type: "content_block_delta",
		delta: { text: { $latin: 3, $cjk: 2 }, estimated_tokens: 5 },
	});
});

const claude = { provider: "anthropic", api: "anthropic-messages", baseUrl: "https://api.anthropic.com" };
const fireworks = { provider: "fireworks", api: "openai-completions", baseUrl: "https://api.fireworks.ai/inference/v1" };

test("extras add one setting and leave the rest of the request alone", () => {
	const body = { messages: [{ role: "user", content: "hi" }], thinking: { type: "adaptive" }, betas: ["a"] };
	assert.deepEqual(addExtras(claude, body), { ...body, betas: ["a", THINKING_TOKEN_COUNT_BETA] });
	assert.deepEqual(body.betas, ["a"]);
	assert.deepEqual(addExtras(fireworks, { messages: [] }), { messages: [], perf_metrics_in_response: true });
});

test("extras skip requests that cannot use them", () => {
	assert.equal(addExtras(claude, { messages: [] }), undefined);
	assert.equal(addExtras(claude, { thinking: { type: "disabled" } }), undefined);
	assert.equal(addExtras({ ...claude, baseUrl: "https://proxy.example.com" }, { thinking: { type: "adaptive" } }), undefined);
	assert.equal(addExtras({ ...fireworks, provider: "groq", baseUrl: "https://api.groq.com/openai/v1" }, {}), undefined);
});

test("OpenRouter lookups only happen on OpenRouter itself", () => {
	const model = { provider: "openrouter", api: "openai-completions", baseUrl: "https://openrouter.ai/api/v1" };
	assert.equal(canLookUp(model, "gen-1"), true);
	assert.equal(canLookUp(model, undefined), false);
	assert.equal(canLookUp({ ...model, baseUrl: "https://openrouter.ai.example.com" }, "gen-1"), false);
});

test("OpenRouter lookup retries until the record exists", async () => {
	const replies = [new Response("{}", { status: 404 }), Response.json({ data: { provider_name: "Host", generation_time: 4600, latency: 3000, streamed: true } })];
	const urls: string[] = [];
	const fetchFn = (async (url: string) => (urls.push(url), replies.shift()!)) as unknown as typeof fetch;
	const found = await lookUpGeneration("gen-1", "key", new AbortController().signal, { fetchFn, delays: [0, 0, 0] });
	assert.deepEqual(found, { host: "Host", server: { generationMs: 1600, afterFirstToken: true } });
	assert.deepEqual(urls, Array(2).fill("https://openrouter.ai/api/v1/generation?id=gen-1"));
});

test("OpenRouter times are used only when they can be told apart", async () => {
	for (const data of [{ generation_time: 1600 }, { generation_time: 1600, latency: 1600, streamed: true }, { generation_time: 1600, latency: 400 }]) {
		const fetchFn = (async () => Response.json({ data })) as unknown as typeof fetch;
		assert.deepEqual(await lookUpGeneration("gen-1", "key", new AbortController().signal, { fetchFn, delays: [0] }), {});
	}
});

test("extras need a pi version that reports rejected requests", () => {
	for (const v of ["1.6.1", "1.12.0", "2.0.0"]) assert.equal(supportsExtras(v), true, v);
	for (const v of ["0.78.0", "0.99.0", "1.0.4", "1.6.0", undefined]) assert.equal(supportsExtras(v), false, v);
});

test("OpenRouter lookup gives up quietly when refused", async () => {
	let calls = 0;
	const fetchFn = (async () => (calls++, new Response("", { status: 401 }))) as unknown as typeof fetch;
	assert.equal(await lookUpGeneration("gen-1", "key", new AbortController().signal, { fetchFn, delays: [0, 0] }), undefined);
	assert.equal(calls, 1);
});
