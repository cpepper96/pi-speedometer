/**
 * Small request changes that get better speed data. On by default, documented
 * in the README, and turned off with `/speed extras off`. None of them touch
 * the prompt, messages or tools.
 */
import type { ServerTiming } from "./signals.ts";

export const THINKING_TOKEN_COUNT_BETA = "thinking-token-count-2026-05-13";

/**
 * Pi 1.6.1 is the first version that reports a rejected request to extensions,
 * so a setting the provider stops accepting can be noticed. Versions before
 * 0.85.0 would also put the Anthropic beta in the request body, where it fails.
 */
export function supportsExtras(piVersion: string | undefined): boolean {
	const [major = 0, minor = 0, patch = 0] = (piVersion ?? "").split(".").map((n) => parseInt(n, 10) || 0);
	return major !== 1 ? major > 1 : minor !== 6 ? minor > 6 : patch >= 1;
}

/** Whether a provider's error blames a setting that `addExtras` added. */
export const blamesExtras = (error: string | undefined) =>
	/thinking-token-count|anthropic-beta|perf_metrics/i.test(error ?? "");

interface ModelInfo {
	provider: string;
	api: string;
	baseUrl?: string;
}

const isHost = (url: string | undefined, host: string) => {
	try {
		const u = new URL(url ?? "");
		return u.protocol === "https:" && u.hostname === host;
	} catch {
		return false;
	}
};

/**
 * Returns the payload to send, or undefined to leave the request alone. Only
 * applies to the provider's own endpoint, because a proxy may reject settings
 * it does not know.
 */
export function addExtras(model: ModelInfo, payload: unknown): Record<string, unknown> | undefined {
	if (!payload || typeof payload !== "object") return undefined;
	const body = payload as Record<string, unknown>;

	if (model.api === "anthropic-messages" && isHost(model.baseUrl, "api.anthropic.com")) {
		const thinking = body.thinking as { type?: string } | undefined;
		if (!thinking || thinking.type === "disabled") return undefined;
		const betas = Array.isArray(body.betas) ? body.betas : [];
		if (betas.includes(THINKING_TOKEN_COUNT_BETA)) return undefined;
		return { ...body, betas: [...betas, THINKING_TOKEN_COUNT_BETA] };
	}

	if (model.api === "openai-completions" && isHost(model.baseUrl, "api.fireworks.ai")) {
		if ("perf_metrics_in_response" in body) return undefined;
		return { ...body, perf_metrics_in_response: true };
	}
	return undefined;
}

export interface Generation {
	host?: string;
	server?: ServerTiming;
}

export const canLookUp = (model: ModelInfo, responseId: string | undefined): responseId is string =>
	isHost(model.baseUrl, "openrouter.ai") && !!responseId?.startsWith("gen-");

/**
 * Asks OpenRouter which host served a response and how long generation took.
 * The record can lag the response, so a miss is retried a few times.
 */
export async function lookUpGeneration(
	id: string,
	apiKey: string,
	signal: AbortSignal,
	{ fetchFn = fetch, delays = [500, 2000, 5000] }: { fetchFn?: typeof fetch; delays?: number[] } = {},
): Promise<Generation | undefined> {
	for (const delay of delays) {
		await new Promise((resolve) => setTimeout(resolve, delay));
		if (signal.aborted) return undefined;
		try {
			const res = await fetchFn(`https://openrouter.ai/api/v1/generation?id=${encodeURIComponent(id)}`, {
				headers: { authorization: `Bearer ${apiKey}` },
				signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
			});
			if (res.ok) {
				const { data } = (await res.json()) as {
					data?: {
						provider_name?: string | null;
						generation_time?: number | null;
						latency?: number | null;
						streamed?: boolean | null;
					};
				};
				const generation: Generation = {};
				if (data?.provider_name) generation.host = data.provider_name;
				// generation_time includes the wait for the first token, which is `latency`.
				const { generation_time: total, latency: first, streamed } = data ?? {};
				if (streamed && total && first && first < total) {
					generation.server = { generationMs: total - first, afterFirstToken: true };
				}
				return generation;
			}
			await res.body?.cancel();
			if (res.status !== 404 && res.status !== 429 && res.status < 500) return undefined;
		} catch {
			// Network trouble or a timeout. The client's own measurement still stands.
		}
	}
	return undefined;
}
