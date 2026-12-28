/**
 * Checks our speed measurement against OpenRouter's own numbers, using about
 * ten cheap real models. Needs OPENROUTER_API_KEY and spends under 2 cents.
 *
 *   OPENROUTER_API_KEY=... npm run test:live
 *
 * We time each stream exactly as the extension does, then ask OpenRouter how
 * long generation took on its side. The two are independent: OpenRouter's
 * figure is never fed into our measurement here.
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { type Method, measure, tps } from "../../src/measure.ts";
import { type RawFacts, readRaw, type TimedSignal } from "../../src/signals.ts";

const API = "https://openrouter.ai/api/v1";
const PROMPT = "Explain how rivers form and change over time, in about 350 words of plain paragraphs.";
const MAX_TOKENS = 1200;
/** Hidden thinking alone can take more than that, and then no visible text comes to time it by. */
const MAX_TOKENS_HIDDEN = 4000;
/** USD per million tokens. OpenRouter also enforces this on every request. */
const MAX_PRICE = 0.6;

const MODELS = 10;
/** Of those, how many can also run with their reasoning hidden. */
const REASONING_MODELS = 4;
const SPARES = 5;

/** Speeds are noisy, so single models may miss. The middle one may not. */
const MAX_MEDIAN_ERROR = 0.1;
const MIN_COMPARED = 6;
const MIN_TOKENS = 50;
const MIN_MS = 200;

export interface Model {
	id: string;
	pricing?: { prompt?: string; completion?: string; request?: string };
	supported_parameters?: string[];
	architecture?: { output_modalities?: string[] };
	expiration_date?: string | null;
}

const canReason = (m: Model) =>
	m.supported_parameters?.some((p) => p === "reasoning" || p === "reasoning_effort") ?? false;

/** Cheapest paid text models, one per author so the hosts vary. Free ones are heavily rate limited. */
export function pickModels(models: readonly Model[]): Model[] {
	const price = (m: Model) => Number(m.pricing?.completion) * 1e6;
	const authors = new Set(["openrouter"]); // routers, not models
	const cheap = models
		.filter(
			(m) =>
				price(m) > 0 &&
				price(m) <= MAX_PRICE &&
				Number(m.pricing?.prompt) * 1e6 <= MAX_PRICE &&
				!Number(m.pricing?.request ?? 0) &&
				!/^~|:/.test(m.id) && // aliases of other models, and variants such as :free
				!m.expiration_date &&
				m.architecture?.output_modalities?.join() === "text",
		)
		.sort((a, b) => price(a) - price(b) || a.id.localeCompare(b.id));
	const onePerAuthor = (list: Model[], limit: number) => {
		const picked: Model[] = [];
		for (const m of list) {
			const author = m.id.split("/")[0]!;
			if (picked.length === limit || authors.has(author)) continue;
			authors.add(author);
			picked.push(m);
		}
		return picked;
	};
	const reasoning = onePerAuthor(cheap.filter(canReason), REASONING_MODELS);
	return [...reasoning, ...onePerAuthor(cheap, MODELS + SPARES - reasoning.length)];
}

export interface Result {
	model: string;
	hidden: boolean;
	host?: string;
	method?: Method;
	ours: number;
	official: number;
	tokens: number;
	/** Why there is nothing to compare. */
	skipped?: string;
	cost: number;
}

type Fetch = typeof fetch;

async function* serverEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ t: number; data: string }> {
	const decoder = new TextDecoder();
	let buffer = "";
	for await (const bytes of body as unknown as AsyncIterable<Uint8Array>) {
		const t = performance.now();
		buffer += decoder.decode(bytes, { stream: true });
		const lines = buffer.split("\n");
		buffer = lines.pop()!;
		for (const line of lines) {
			const data = line.startsWith("data:") ? line.slice(5).trim() : "";
			if (data && data !== "[DONE]") yield { t, data };
		}
	}
}

interface Generation {
	generation_time?: number | null;
	latency?: number | null;
	native_tokens_completion?: number | null;
	provider_name?: string | null;
}

async function officialNumbers(id: string, headers: HeadersInit, fetchFn: Fetch, waits: number[]) {
	for (const wait of waits) {
		await new Promise((resolve) => setTimeout(resolve, wait));
		const res = await fetchFn(`${API}/generation?id=${encodeURIComponent(id)}`, {
			headers,
			signal: AbortSignal.timeout(10_000),
		});
		if (res.ok) return ((await res.json()) as { data?: Generation }).data;
		await res.body?.cancel();
	}
	return undefined;
}

async function runModel(model: Model, hidden: boolean, headers: HeadersInit, fetchFn: Fetch, waits: number[]): Promise<Result> {
	const result: Result = { model: model.id, hidden, ours: NaN, official: NaN, tokens: 0, cost: 0 };
	const skip = (skipped: string) => ({ ...result, skipped });
	const signals: TimedSignal[] = [];
	const facts: Partial<RawFacts> = {};
	let id: string | undefined;
	let output = 0;

	const requestAt = performance.now();
	const res = await fetchFn(`${API}/chat/completions`, {
		method: "POST",
		headers: { ...headers, "content-type": "application/json" },
		body: JSON.stringify({
			model: model.id,
			messages: [{ role: "user", content: PROMPT }],
			max_tokens: hidden ? MAX_TOKENS_HIDDEN : MAX_TOKENS,
			stream: true,
			stream_options: { include_usage: true },
			provider: { max_price: { prompt: MAX_PRICE, completion: MAX_PRICE } },
			...(canReason(model) ? { reasoning: { effort: "low", exclude: hidden } } : {}),
		}),
		signal: AbortSignal.timeout(90_000),
	});
	if (!res.ok || !res.body) {
		await res.body?.cancel();
		return skip(`HTTP ${res.status}`);
	}
	for await (const { t, data } of serverEvents(res.body)) {
		const chunk = JSON.parse(data) as { id?: string; error?: { message?: string }; usage?: { completion_tokens?: number; cost?: number } };
		if (chunk.error) return skip("stream error");
		id ??= chunk.id;
		output = chunk.usage?.completion_tokens ?? output;
		result.cost = chunk.usage?.cost ?? result.cost;
		const { signals: found, server: _unused, ...rest } = readRaw("openai-completions", chunk)!;
		signals.push(...found.map((s) => ({ ...s, t })));
		for (const [key, value] of Object.entries(rest)) if (value !== undefined) Object.assign(facts, { [key]: value });
	}
	const endAt = performance.now();
	if (!id || !output) return skip("no usage");
	if (facts.outputExcludesReasoning) output += facts.reasoning ?? 0;

	const speed = measure({ requestAt, endAt, signals, output, reasoning: facts.reasoning });
	const generation = await officialNumbers(id, headers, fetchFn, waits);
	Object.assign(result, {
		host: generation?.provider_name ?? facts.host,
		method: speed.method,
		ours: speed.method ? tps(speed) : NaN,
		tokens: output,
	});
	if (!generation) return skip("no OpenRouter record");
	// OpenRouter's formula: (generation_time - latency) / (native_tokens_completion - 1) per token.
	const { generation_time: total, latency: first, native_tokens_completion: tokens } = generation;
	if (!total || !first || !tokens) return skip("OpenRouter record has no timing");
	const ms = total - first;
	if (tokens < MIN_TOKENS || ms < MIN_MS) return skip("too short to compare");
	result.official = tps({ tokens: tokens - 1, ms });
	return speed.method ? result : skip("we could not time it");
}

export const errorOf = (r: Result) => r.ours / r.official - 1;

const median = (values: number[]) => {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/**
 * Judges only responses whose tokens were all visible. Hidden-reasoning runs
 * are shown but not judged, because OpenRouter does not document whether its
 * first-token time covers reasoning it leaves out of the stream.
 */
export function judge(results: readonly Result[]): { ok: boolean; message: string } {
	const compared = results.filter((r) => !r.skipped && !r.hidden && r.method === "streamed");
	if (compared.length < MIN_COMPARED) {
		return { ok: false, message: `Only ${compared.length} models could be compared, and at least ${MIN_COMPARED} are needed.` };
	}
	const error = median(compared.map((r) => Math.abs(errorOf(r))));
	const ok = error <= MAX_MEDIAN_ERROR;
	return {
		ok,
		message: `Median difference from OpenRouter: ${(error * 100).toFixed(1)}% over ${compared.length} models (limit ${MAX_MEDIAN_ERROR * 100}%).`,
	};
}

export function report(results: readonly Result[]): string {
	const n = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : "—");
	return [
		"| Model | Host | Reasoning | Tokens | Ours (tok/s) | OpenRouter (tok/s) | Difference | Method or problem |",
		"| --- | --- | --- | --- | --- | --- | --- | --- |",
		...results.map((r) => {
			const difference = errorOf(r) * 100;
			const signed = Number.isFinite(difference) ? `${difference > 0 ? "+" : ""}${difference.toFixed(1)}%` : "—";
			const cells = [r.model, r.host ?? "—", r.hidden ? "hidden" : "as sent", r.tokens, n(r.ours), n(r.official), signed, r.skipped ?? r.method];
			return `| ${cells.join(" | ")} |`;
		}),
	].join("\n");
}

export async function run(
	key: string,
	{ fetchFn = fetch, waits = [1000, 2000, 4000, 8000], log = console.log }: { fetchFn?: Fetch; waits?: number[]; log?: (line: string) => void } = {},
): Promise<Result[]> {
	const headers = { authorization: `Bearer ${key}` };
	const res = await fetchFn(`${API}/models`, { headers, signal: AbortSignal.timeout(30_000) });
	if (!res.ok) throw new Error(`OpenRouter's model list returned HTTP ${res.status}`);
	const models = pickModels(((await res.json()) as { data: Model[] }).data);

	const attempt = async (model: Model, hidden: boolean) => {
		log(`${model.id}${hidden ? " (reasoning hidden)" : ""}`);
		try {
			return await runModel(model, hidden, headers, fetchFn, waits);
		} catch (error) {
			const skipped = error instanceof Error ? error.name : "failed";
			return { model: model.id, hidden, ours: NaN, official: NaN, tokens: 0, cost: 0, skipped };
		}
	};
	// One at a time, so the streams do not slow each other down.
	const results: Result[] = [];
	let compared = 0;
	for (const model of models) {
		if (compared === MODELS) break;
		const result = await attempt(model, false);
		results.push(result);
		if (result.skipped) continue;
		compared++;
		if (canReason(model) && results.filter((r) => r.hidden).length < REASONING_MODELS) {
			results.push(await attempt(model, true));
		}
	}
	return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const key = process.env.OPENROUTER_API_KEY;
	if (!key) {
		console.error("Set OPENROUTER_API_KEY to run the live speed test. It spends under 2 cents.");
		process.exit(1);
	}
	const results = await run(key);
	const { ok, message } = judge(results);
	const cost = results.reduce((a, r) => a + r.cost, 0);
	const text = `${report(results)}\n\n${ok ? "PASS" : "FAIL"}: ${message} Cost: $${cost.toFixed(4)}.\n`;
	console.log(`\n${text}`);
	if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
	process.exitCode = ok ? 0 : 1;
}
