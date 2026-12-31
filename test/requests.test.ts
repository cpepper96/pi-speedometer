import assert from "node:assert/strict";
import { test } from "node:test";
import { addExtras, canLookUp, lookUpGeneration, supportsExtras, THINKING_TOKEN_COUNT_BETA } from "../src/extras.ts";
import { redact } from "../src/recorder.ts";

const claude = { provider: "anthropic", api: "anthropic-messages", baseUrl: "https://api.anthropic.com" };
const fireworks = { provider: "fireworks", api: "openai-completions", baseUrl: "https://api.fireworks.ai/inference/v1" };
const openrouter = { provider: "openrouter", api: "openai-completions", baseUrl: "https://openrouter.ai/api/v1" };

test("extras add one setting and leave the rest of the request alone", () => {
	const body = { messages: [{ role: "user", content: "hi" }], thinking: { type: "adaptive" }, betas: ["a"] };
	assert.deepEqual(addExtras(claude, body), { ...body, betas: ["a", THINKING_TOKEN_COUNT_BETA] });
	assert.deepEqual(body.betas, ["a"]);
	assert.deepEqual(addExtras(fireworks, { messages: [] }), { messages: [], perf_metrics_in_response: true });
});

test("extras leave a request alone when it is not thinking or goes to a proxy", () => {
	const thinking = { thinking: { type: "adaptive" } };
	assert.equal(addExtras(claude, { messages: [] }), undefined);
	assert.equal(addExtras(claude, { thinking: { type: "disabled" } }), undefined);
	assert.equal(addExtras({ ...claude, baseUrl: "https://proxy.example.com" }, thinking), undefined);
	assert.equal(addExtras({ ...fireworks, baseUrl: "https://api.groq.com/openai/v1" }, {}), undefined);
});

test("extras need a pi version that reports rejected requests", () => {
	for (const v of ["1.6.1", "1.12.0", "2.0.0"]) assert.equal(supportsExtras(v), true, v);
	for (const v of ["0.99.0", "1.0.4", "1.6.0", undefined]) assert.equal(supportsExtras(v), false, v);
});

test("the OpenRouter key is only ever sent to OpenRouter", () => {
	assert.equal(canLookUp(openrouter, "gen-1"), true);
	assert.equal(canLookUp({ ...openrouter, baseUrl: "https://openrouter.ai.example.com" }, "gen-1"), false);
	assert.equal(canLookUp({ ...openrouter, baseUrl: "http://openrouter.ai/api/v1" }, "gen-1"), false);
});

const lookUp = (...replies: Response[]) =>
	lookUpGeneration("gen-1", "key", new AbortController().signal, {
		fetchFn: (async () => replies.shift()!) as unknown as typeof fetch,
		delays: replies.map(() => 0),
	});

test("the OpenRouter lookup waits for the record, and leaves out the time to first token", async () => {
	const record = { provider_name: "Host", generation_time: 4600, latency: 3000, streamed: true };
	assert.deepEqual(await lookUp(new Response("{}", { status: 404 }), Response.json({ data: record })), {
		host: "Host",
		server: { generationMs: 1600, afterFirstToken: true },
	});
	assert.deepEqual(await lookUp(Response.json({ data: { ...record, streamed: false } })), { host: "Host" });
	assert.deepEqual(await lookUp(Response.json({ data: { ...record, latency: null } })), { host: "Host" });
	assert.deepEqual(await lookUp(Response.json({ data: { ...record, latency: 4580 } })), { host: "Host" }, "a reply held back whole");
});

test("recordings keep times and sizes but never text", () => {
	const secret = "hunter2";
	const events = [
		{ id: secret, choices: [{ delta: { content: secret, tool_calls: [{ function: { name: secret, arguments: `{"p":"${secret}"}` } }] }, finish_reason: `${secret} x` }] },
		{ type: "content_block_start", content_block: { type: "tool_use", name: secret, input: { [secret]: 7 } } },
		{ type: "response.created", response: { instructions: secret, tools: [{ [secret]: secret }], metadata: { [secret]: secret } } },
		{ candidates: [{ content: { parts: [{ functionCall: { name: secret, args: { [secret]: secret } } }, { text: secret }] } }] },
		{ unknown: { [secret]: [secret] } },
	];
	for (const event of events) assert.ok(!JSON.stringify(redact(event)).includes(secret), JSON.stringify(redact(event)));
	assert.deepEqual(redact({ type: "content_block_delta", delta: { text: "hi 漢字", estimated_tokens: 5 } }), {
		type: "content_block_delta",
		delta: { text: { $latin: 3, $cjk: 2 }, estimated_tokens: 5 },
	});
});
