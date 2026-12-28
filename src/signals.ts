/**
 * Turns provider stream events into a small set of timing signals.
 *
 * Content is read from Pi's raw `provider_stream_event` for the three API
 * families below. Everything else (Google, Mistral, Bedrock, custom APIs, and
 * Pi versions before 0.99.0) uses Pi's normalized `message_update` events.
 */
import { sizeOf, type TextSize } from "./text.ts";

/**
 * - `text`, `tool`: visible output
 * - `thinking`: reasoning text, which may be the real tokens or a summary
 * - `summary`: text the provider says is a summary, so its length says nothing
 *   about how many tokens were generated
 */
export type Channel = "text" | "tool" | "thinking" | "summary";

export type Signal =
	/** The provider opened a reasoning block. Its text may never arrive. */
	| { kind: "open" }
	| { kind: "content"; channel: Channel; size: TextSize }
	/** The provider's running estimate of hidden reasoning tokens. */
	| { kind: "hidden"; tokens: number };

export type TimedSignal = Signal & { t: number };

/** Timings measured by the provider. All durations are in milliseconds. */
export interface ServerTiming {
	/** Time spent generating output tokens. */
	generationMs: number;
	/** True when generationMs starts at the first token, so that token is not timed. */
	afterFirstToken?: boolean;
	promptMs?: number;
	queueMs?: number;
}

export interface RawFacts {
	signals: Signal[];
	server?: ServerTiming;
	/** Upstream host behind a router such as OpenRouter. */
	host?: string;
	/** Reasoning tokens, only when the provider really reported them. */
	reasoning?: number;
	/** Set when the provider's output count leaves reasoning out. */
	outputExcludesReasoning?: boolean;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined =>
	v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined;
const num = (v: unknown): number | undefined => {
	// Fireworks may send metric values as strings.
	const n = typeof v === "string" && v.trim() ? Number(v) : v;
	return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};

const content = (channel: Channel, value: unknown): Signal[] => {
	const size = sizeOf(value);
	return size ? [{ kind: "content", channel, size }] : [];
};

const seconds = (v: unknown) => {
	const n = num(v);
	return n === undefined ? undefined : n * 1000;
};

/** Server timings from an OpenAI-style chunk. Field sources are in docs/metrics.md. */
export function readServerTiming(chunk: Obj): ServerTiming | undefined {
	const usage = obj(chunk.usage);

	// Groq puts timings in usage, Cerebras in time_info. Both use seconds.
	for (const src of [obj(chunk.time_info), usage, obj(obj(chunk.x_groq)?.usage)]) {
		const generationMs = seconds(src?.completion_time);
		if (src && generationMs) {
			return { generationMs, promptMs: seconds(src.prompt_time), queueMs: seconds(src.queue_time) };
		}
	}

	// vLLM with --enable-per-request-metrics.
	const vllm = obj(chunk.metrics);
	const vllmMs = num(vllm?.generation_time_ms);
	if (vllm && vllmMs) {
		return { generationMs: vllmMs, afterFirstToken: true, queueMs: num(vllm.queue_time_ms) };
	}

	// llama.cpp server.
	const llama = obj(chunk.timings);
	const llamaMs = num(llama?.predicted_ms);
	if (llama && llamaMs) return { generationMs: llamaMs, promptMs: num(llama.prompt_ms) };

	// SambaNova reports a rate after the first token instead of a duration.
	const rate = num(usage?.completion_tokens_after_first_per_sec);
	const tokens = num(usage?.completion_tokens);
	if (rate && tokens && tokens > 1) {
		return { generationMs: ((tokens - 1) / rate) * 1000, afterFirstToken: true };
	}

	// Fireworks, when the request sets perf_metrics_in_response.
	const fw = obj(chunk.perf_metrics);
	if (fw) {
		const total = seconds(fw["server-processing-time"]);
		const first = seconds(fw["server-time-to-first-token"]);
		if (total && first !== undefined && total > first) {
			return { generationMs: total - first, afterFirstToken: true };
		}
	}
	return undefined;
}

function readCompletions(chunk: Obj): RawFacts {
	const facts: RawFacts = { signals: [], server: readServerTiming(chunk) };
	if (typeof chunk.provider === "string") facts.host = chunk.provider;

	const choice = obj(Array.isArray(chunk.choices) ? chunk.choices[0] : undefined);
	const usage = obj(chunk.usage) ?? obj(choice?.usage);
	if (usage) {
		const reasoning =
			num(obj(usage.completion_tokens_details)?.reasoning_tokens) ?? num(usage.reasoning_tokens);
		facts.reasoning = reasoning;
		const prompt = num(usage.prompt_tokens);
		const completion = num(usage.completion_tokens);
		if (reasoning && prompt !== undefined && completion !== undefined) {
			facts.outputExcludesReasoning = num(usage.total_tokens) === prompt + completion + reasoning;
		}
	}

	const delta = obj(choice?.delta);
	if (delta) {
		// Some hosts repeat the same reasoning under two names, so take the first.
		for (const field of ["reasoning_content", "reasoning", "reasoning_text"]) {
			const found = content("thinking", delta[field]);
			if (found.length) {
				facts.signals.push(...found);
				break;
			}
		}
		facts.signals.push(...content("text", delta.content), ...content("text", delta.refusal));
		for (const call of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
			const fn = obj(obj(call)?.function) ?? obj(obj(call)?.custom);
			facts.signals.push(...content("tool", fn?.name), ...content("tool", fn?.arguments ?? fn?.input));
		}
	}
	return facts;
}

function readResponses(event: Obj): RawFacts {
	const signals: Signal[] = [];
	switch (event.type) {
		case "response.output_item.added": {
			const item = obj(event.item);
			if (item?.type === "reasoning") signals.push({ kind: "open" });
			// The name counts as output, so a call with no arguments is still seen.
			if (item?.type === "function_call" || item?.type === "custom_tool_call") {
				signals.push(...content("tool", item.name));
			}
			break;
		}
		case "response.reasoning_summary_text.delta":
			signals.push(...content("summary", event.delta));
			break;
		case "response.reasoning_text.delta":
			signals.push(...content("thinking", event.delta));
			break;
		case "response.output_text.delta":
		case "response.refusal.delta":
			signals.push(...content("text", event.delta));
			break;
		case "response.function_call_arguments.delta":
		case "response.custom_tool_call_input.delta":
			signals.push(...content("tool", event.delta));
			break;
	}
	const usage = obj(obj(event.response)?.usage);
	return { signals, reasoning: num(obj(usage?.output_tokens_details)?.reasoning_tokens) };
}

function readAnthropic(event: Obj): RawFacts {
	const signals: Signal[] = [];
	if (event.type === "content_block_start") {
		const block = obj(event.content_block);
		if (block?.type === "thinking" || block?.type === "redacted_thinking") signals.push({ kind: "open" });
		// The name counts as output, so a call with no arguments is still seen.
		if (block?.type === "tool_use") signals.push(...content("tool", block.name));
	} else if (event.type === "content_block_delta") {
		const delta = obj(event.delta) ?? {};
		const tokens = num(delta.estimated_tokens);
		if (tokens) signals.push({ kind: "hidden", tokens });
		signals.push(
			...content("thinking", delta.thinking),
			...content("text", delta.text),
			...content("tool", delta.partial_json),
		);
	}
	const details = obj(obj(event.usage)?.output_tokens_details);
	return { signals, reasoning: num(details?.thinking_tokens) };
}

const RAW_READERS: Record<string, (data: Obj) => RawFacts> = {
	"openai-completions": readCompletions,
	"openai-responses": readResponses,
	"azure-openai-responses": readResponses,
	"openai-codex-responses": readResponses,
	"anthropic-messages": readAnthropic,
};

/** Returns undefined when this API's content has to come from `message_update`. */
export function readRaw(api: string, data: unknown): RawFacts | undefined {
	const event = obj(data);
	return event ? RAW_READERS[api]?.(event) : undefined;
}

/**
 * APIs where Pi's `thinking_start` means the provider opened a reasoning block.
 * For the others (Gemini, Bedrock, Mistral) Pi sends it with the first thinking
 * text, which can be seconds after thinking began.
 */
const SIGNALS_THINKING_START = new Set([
	"anthropic-messages",
	"openai-responses",
	"azure-openai-responses",
	"openai-codex-responses",
	"google-interactions",
]);

/** Signals from Pi's normalized `message_update` events. */
export function readUpdate(api: string, event: { type: string; delta?: unknown }): Signal[] {
	switch (event.type) {
		case "thinking_start":
			return SIGNALS_THINKING_START.has(api) ? [{ kind: "open" }] : [];
		case "toolcall_start":
			// Stands in for the tool's name, so a call with no arguments is still seen.
			return [{ kind: "content", channel: "tool", size: { latin: 4, cjk: 0 } }];
		case "thinking_delta":
			return content("thinking", event.delta);
		case "text_delta":
			return content("text", event.delta);
		case "toolcall_delta":
			return content("tool", event.delta);
		default:
			return [];
	}
}
