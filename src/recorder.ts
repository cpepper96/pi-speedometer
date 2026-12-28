/**
 * Strips stream events down to structure, numbers and text lengths, so a
 * recording can be shared and replayed without exposing the conversation.
 */
import { measureText } from "./text.ts";

/** Objects that hold provider structure rather than user or model content. */
const STRUCTURE = new Set([
	"choices", "delta", "message", "usage", "response", "item", "output", "content", "part", "parts",
	"candidates", "content_block", "tool_calls", "function", "usageMetadata", "x_groq", "time_info",
	"perf_metrics", "metrics", "timings", "completion_tokens_details", "prompt_tokens_details",
	"output_tokens_details", "input_tokens_details", "cache_creation",
]);

/** Strings that name an API concept. Every other string becomes a length. */
const LABELS = new Set([
	"type", "object", "role", "status", "finish_reason", "stop_reason", "finishReason", "service_tier",
]);

const redactText = (text: string) => {
	const { latin, cjk } = measureText(text);
	return cjk ? { $latin: latin, $cjk: cjk } : { $latin: latin };
};

export function redact(value: unknown, key = "", insideStructure = true): unknown {
	if (value === null || typeof value === "number" || typeof value === "boolean") return value;
	if (typeof value === "string") {
		if (LABELS.has(key) && /^[\w.-]{1,64}$/.test(value)) return value;
		// Fireworks may send metrics as strings.
		if (key.startsWith("server-") && Number.isFinite(Number(value))) return Number(value);
		return redactText(value);
	}
	if (typeof value !== "object") return undefined;
	if (!insideStructure) return redactText(JSON.stringify(value));
	if (Array.isArray(value)) return value.map((v) => redact(v, key));
	return Object.fromEntries(
		Object.entries(value).map(([k, v]) => [k, redact(v, k, STRUCTURE.has(k))]),
	);
}
