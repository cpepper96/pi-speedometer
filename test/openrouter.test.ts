/** Tests the live speed test itself, against a fake OpenRouter. No network or key needed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, type Model, pickModels, type Result, report, run } from "./live/openrouter.ts";

const model = (id: string, perMillion: number, over: Partial<Model> = {}): Model => ({
	id,
	pricing: { prompt: "0", completion: String(perMillion / 1e6) },
	architecture: { output_modalities: ["text"] },
	supported_parameters: ["max_tokens"],
	...over,
});

test("picks cheap paid text models from different authors", () => {
	const picked = pickModels([
		model("a/one", 0.2), model("a/two", 0.1), model("b/free", 0), model("c/pricey", 5),
		model("d/x:free", 0.1), model("~a/latest", 0.1), model("openrouter/auto", 0.1), model("e/retiring", 0.1, { expiration_date: "2027-01-01" }),
		model("f/fee", 0.1, { pricing: { prompt: "0", completion: "1e-7", request: "0.01" } }),
		model("g/image", 0.1, { architecture: { output_modalities: ["text", "image"] } }),
		model("h/thinker", 0.5, { supported_parameters: ["reasoning"] }),
	]);
	assert.deepEqual(picked.map((m) => m.id), ["h/thinker", "a/two"]);
});

const result = (ours: number, over: Partial<Result> = {}): Result => ({
	model: "m", hidden: false, method: "streamed", ours, official: 100, tokens: 500, cost: 0, ...over,
});

test("passes when the middle model agrees, whatever one outlier does", () => {
	assert.equal(judge([...Array(6).fill(result(104)), result(300)]).ok, true);
	assert.equal(judge(Array(7).fill(result(115))).ok, false);
	assert.equal(judge(Array(7).fill(result(85))).ok, false);
});

test("fails when too few models could be compared", () => {
	const unusable = [result(100, { skipped: "HTTP 429" }), result(100, { hidden: true }), result(100, { method: "estimated" })];
	assert.equal(judge([...Array(5).fill(result(100)), ...unusable]).ok, false);
});

test("measures a stream and compares it with OpenRouter's record", async () => {
	const TPS = 400;
	const TOKENS = 200;
	const sent: { url: string; body?: Record<string, unknown> }[] = [];
	const fetchFn = (async (url: string, init?: RequestInit) => {
		const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
		sent.push({ url, body });
		if (url.endsWith("/models")) {
			return Response.json({ data: [model("a/good", 0.1), model("b/down", 0.2)] });
		}
		if (url.includes("/generation?")) {
			const first = 50;
			return Response.json({
				data: { latency: first, generation_time: first + ((TOKENS - 1) / TPS) * 1000, native_tokens_completion: TOKENS, provider_name: "HostX" },
			});
		}
		if (body?.model === "b/down") return new Response("busy", { status: 503 });
		const encoder = new TextEncoder();
		const start = performance.now() + 50;
		const stream = new ReadableStream<Uint8Array>({
			async start(controller) {
				const send = (data: object) => controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id: "gen-1", ...data })}\n\n`));
				controller.enqueue(encoder.encode(": OPENROUTER PROCESSING\n\n"));
				for (let n = 5; n <= TOKENS; n += 5) {
					await new Promise((r) => setTimeout(r, Math.max(0, start + (n / TPS) * 1000 - performance.now())));
					send({ choices: [{ delta: { content: "word".repeat(5) } }] });
				}
				send({ choices: [], usage: { completion_tokens: TOKENS, cost: 0.0001 } });
				controller.enqueue(encoder.encode("data: [DONE]\n\n"));
				controller.close();
			},
		});
		return new Response(stream);
	}) as unknown as typeof fetch;

	const results = await run("key", { fetchFn, waits: [0], log: () => {} });
	assert.equal(results.length, 2);
	const [good, down] = results as [Result, Result];
	assert.equal(good.skipped, undefined);
	assert.equal(good.method, "streamed");
	assert.ok(Math.abs(good.ours / good.official - 1) < 0.1, `ours ${good.ours}, official ${good.official}`);
	assert.equal(down.skipped, "HTTP 503");
	assert.match(report(results), /\| a\/good \| HostX \| as sent \| 200 \|/);
	assert.deepEqual(sent[1]!.body!.provider, { max_price: { prompt: 0.6, completion: 0.6 } });
});
