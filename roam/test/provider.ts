// A model provider on this machine that writes one token every so often, so a test knows the right answer.
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** How a model answers its next request. `hidden`: thinking tokens it writes out of sight first. */
export type Answer = { readonly rate: number; readonly hidden?: number; readonly visible: number };

export type FakeProvider = {
	readonly url: string;
	/** The bodies of the requests it got. */
	readonly requests: Record<string, unknown>[];
	/** What the next requests get, in turn; the last one repeats. */
	answer(...answers: readonly Answer[]): void;
	close(): Promise<void>;
};

/** The wait before the first token. */
const PREFILL_MS = 400;
const WORDS =
	"The gauge follows every token as it lands, so what you read here is the pace of the provider and nothing else. ".split(
		/(?<= )/,
	);
const wordAt = (n: number) => WORDS[n % WORDS.length]!;

export async function fakeProvider(): Promise<FakeProvider> {
	const requests: Record<string, unknown>[] = [];
	let answers: readonly Answer[] = [{ rate: 100, visible: 100 }];
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => {
			body += chunk;
		});
		req.on("end", () => {
			const request = JSON.parse(body || "{}") as Record<string, unknown>;
			requests.push(request);
			const [answer, ...rest] = answers;
			if (rest.length > 0) answers = rest;
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.flushHeaders();
			res.socket?.setNoDelay(true);
			const write = req.url?.includes("/messages") ? messages : completions;
			void write(res, String(request.model), answer!);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		requests,
		answer: (...next) => {
			answers = next;
		},
		close: () =>
			new Promise((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}

/** Waits until token `n` is due. */
function clock(rate: number): (n: number) => Promise<void> {
	const start = performance.now() + PREFILL_MS;
	return (n) =>
		new Promise((resolve) => setTimeout(resolve, Math.max(0, start + (n * 1000) / rate - performance.now())));
}

/** OpenAI's chat completions; hidden thinking shows only in the final count. */
async function completions(res: ServerResponse, model: string, { rate, hidden = 0, visible }: Answer): Promise<void> {
	const at = clock(rate);
	const send = (more: object) =>
		res.write(
			`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model, ...more })}\n\n`,
		);
	for (let n = 1; n <= visible; n++) {
		await at(hidden + n);
		send({ choices: [{ index: 0, delta: { content: wordAt(n - 1) }, finish_reason: null }] });
	}
	send({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
	const completion = hidden + visible;
	send({
		choices: [],
		usage: {
			prompt_tokens: 20,
			completion_tokens: completion,
			total_tokens: 20 + completion,
			completion_tokens_details: { reasoning_tokens: hidden },
		},
	});
	res.end("data: [DONE]\n\n");
}

/** Anthropic's messages: thinking opens a block at once, and only a summary of it arrives. */
async function messages(res: ServerResponse, model: string, { rate, hidden = 0, visible }: Answer): Promise<void> {
	const at = clock(rate);
	const send = (type: string, more: object) =>
		res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
	const usage = { input_tokens: 20, output_tokens: 1 };
	send("message_start", { message: { id: "m1", type: "message", role: "assistant", model, content: [], usage } });
	await at(0);
	if (hidden > 0) {
		send("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } });
		await at(hidden);
		send("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "Weighing it up." } });
		send("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: "x" } });
		send("content_block_stop", { index: 0 });
	}
	const index = hidden > 0 ? 1 : 0;
	send("content_block_start", { index, content_block: { type: "text", text: "" } });
	for (let n = 1; n <= visible; n++) {
		await at(hidden + n);
		send("content_block_delta", { index, delta: { type: "text_delta", text: wordAt(n - 1) } });
	}
	send("content_block_stop", { index });
	send("message_delta", {
		delta: { stop_reason: "end_turn" },
		usage: { output_tokens: hidden + visible, output_tokens_details: { thinking_tokens: hidden } },
	});
	send("message_stop", {});
	res.end();
}
