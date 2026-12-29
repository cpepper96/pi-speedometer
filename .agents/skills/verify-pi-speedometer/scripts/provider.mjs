import { createServer } from "node:http";

const TRUE_TPS = 100;
const PREFILL_MS = 500;
const WORD = " word";

const THINKING_BETA = "thinking-token-count-2026-05-13";

const sleepUntil = (t) => new Promise((r) => setTimeout(r, Math.max(0, t - performance.now())));

function stream(res) {
	const start = performance.now() + PREFILL_MS;
	res.writeHead(200, { "content-type": "text/event-stream" });
	res.flushHeaders();
	res.socket.setNoDelay(true);
	return {
		tokenDone: (n) => sleepUntil(start + (n * 1000) / TRUE_TPS),
		data: (body) => res.write(`data: ${JSON.stringify(body)}\n\n`),
		event: (type, body) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...body })}\n\n`),
	};
}

async function completions(res, model, { hidden, visible, extra = {} }) {
	const { tokenDone, data } = stream(res);
	const base = { id: "gen-1", object: "chat.completion.chunk", created: 1, model };
	for (let n = 1; n <= visible; n++) {
		await tokenDone(hidden + n);
		data({ ...base, choices: [{ index: 0, delta: { content: WORD }, finish_reason: null }] });
	}
	data({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
	data({
		...base,
		choices: [],
		usage: {
			prompt_tokens: 1000,
			completion_tokens: hidden + visible,
			total_tokens: 1000 + hidden + visible,
			completion_tokens_details: { reasoning_tokens: hidden },
		},
		...extra,
	});
	res.end("data: [DONE]\n\n");
}

async function responses(res, { hidden, visible }) {
	const { tokenDone, event } = stream(res);
	let sequence_number = 0;
	const send = (type, body) => event(type, { sequence_number: sequence_number++, ...body });
	const reasoning = { id: "rs1", type: "reasoning", summary: [] };
	const text = (value) => ({ type: "output_text", text: value, annotations: [] });
	const message = (status, content) => ({ id: "m1", type: "message", role: "assistant", status, content });
	send("response.created", { response: { id: "r1", status: "in_progress", output: [] } });
	await tokenDone(0);
	send("response.output_item.added", { output_index: 0, item: reasoning });
	await tokenDone(hidden);
	send("response.output_item.done", { output_index: 0, item: reasoning });
	send("response.output_item.added", { output_index: 1, item: message("in_progress", []) });
	send("response.content_part.added", { output_index: 1, item_id: "m1", content_index: 0, part: text("") });
	for (let n = 1; n <= visible; n++) {
		await tokenDone(hidden + n);
		send("response.output_text.delta", { output_index: 1, item_id: "m1", content_index: 0, delta: WORD });
	}
	const item = message("completed", [text(WORD.repeat(visible))]);
	send("response.output_item.done", { output_index: 1, item });
	send("response.completed", {
		response: {
			id: "r1",
			status: "completed",
			output: [item],
			usage: {
				input_tokens: 1000,
				output_tokens: hidden + visible,
				total_tokens: 1000 + hidden + visible,
				input_tokens_details: { cached_tokens: 0 },
				output_tokens_details: { reasoning_tokens: hidden },
			},
		},
	});
	res.end();
}

async function messages(res, model, { hidden, visible, streamsCounts }) {
	const { tokenDone, event } = stream(res);
	event("message_start", {
		message: { id: "a1", type: "message", role: "assistant", model, content: [], usage: { input_tokens: 1000, output_tokens: 1 } },
	});
	await tokenDone(0);
	event("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } });
	for (let n = 100; n <= hidden; n += 100) {
		await tokenDone(n);
		if (streamsCounts) event("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "", estimated_tokens: 100 } });
	}
	event("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "Short summary of the reasoning." } });
	event("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: "x" } });
	event("content_block_stop", { index: 0 });
	event("content_block_start", { index: 1, content_block: { type: "text", text: "" } });
	for (let n = 1; n <= visible; n++) {
		await tokenDone(hidden + n);
		event("content_block_delta", { index: 1, delta: { type: "text_delta", text: WORD } });
	}
	event("content_block_stop", { index: 1 });
	event("message_delta", {
		delta: { stop_reason: "end_turn" },
		usage: { output_tokens: hidden + visible, output_tokens_details: { thinking_tokens: hidden } },
	});
	event("message_stop", {});
	res.end();
}

const FIREWORKS_METRICS = { "server-time-to-first-token": "0.4", "server-processing-time": "1.992" };
const OPENROUTER_RECORD = { provider_name: "HostX", generation_time: 2000, latency: 408, streamed: true };

export async function startProvider() {
	const requests = [];
	const server = createServer((req, res) => {
		let raw = "";
		req.on("data", (chunk) => (raw += chunk));
		req.on("end", async () => {
			const body = JSON.parse(raw || "{}");
			const betas = String(req.headers["anthropic-beta"] ?? "");
			requests.push({ url: req.url, authorization: req.headers.authorization, betas, body });
			const json = (status, value) => {
				res.writeHead(status, { "content-type": "application/json" });
				res.end(JSON.stringify(value));
			};
			switch (body.model) {
				case undefined:
					return json(200, { data: OPENROUTER_RECORD });
				case "visible":
				case "routed":
					return completions(res, body.model, { hidden: 0, visible: 200 });
				case "hidden":
				case "routed-reasoner":
					return completions(res, body.model, { hidden: 600, visible: 200 });
				case "fireworks":
					return completions(res, body.model, {
						hidden: 0,
						visible: 200,
						extra: body.perf_metrics_in_response ? { perf_metrics: FIREWORKS_METRICS } : {},
					});
				case "openai-reasoner":
					return responses(res, { hidden: 600, visible: 200 });
				case "claude-counts":
					return messages(res, body.model, { hidden: 600, visible: 200, streamsCounts: betas.includes(THINKING_BETA) });
				case "claude-rejects":
					if (!betas.includes(THINKING_BETA)) return messages(res, body.model, { hidden: 100, visible: 200 });
					return json(400, {
						type: "error",
						error: {
							type: "invalid_request_error",
							message: `Unexpected value(s) \`${THINKING_BETA}\` for the \`anthropic-beta\` header`,
						},
					});
				default:
					return json(404, { error: { message: `no model ${body.model}` } });
			}
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		url: `http://127.0.0.1:${server.address().port}`,
		requests,
		close: () => {
			server.closeAllConnections();
			server.close();
		},
	};
}
