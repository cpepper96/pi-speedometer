/**
 * pi-speedometer — how fast is this provider really generating?
 *
 * Shows a live estimate while a response streams, then the most accurate final
 * speed the provider's data allows, including when reasoning is hidden.
 * A `~` always marks an estimate. See docs/metrics.md for the methods.
 *
 * Commands:
 *   /speed               recent turns and session averages
 *   /speed <n>           show the last n turns
 *   /speed clear         reset history
 *   /speed csv           export history to ~/.pi/pi-speedometer-<timestamp>.csv
 *   /speed record        start or stop recording stream timings (never text)
 *   /speed extras on|off change requests to get better data (on by default)
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { type ExtensionAPI, type ExtensionContext, VERSION } from "@earendil-works/pi-coding-agent";
import { addExtras, blamesExtras, canLookUp, lookUpGeneration, supportsExtras } from "../src/extras.ts";
import {
	averages,
	formatCsv,
	formatLive,
	formatReport,
	formatTurn,
	gauge,
	keyOf,
	shownTps,
	type TurnStat,
} from "../src/format.ts";
import { type Calibration, LiveMeter, learn, newCalibration } from "../src/live.ts";
import { applyServerTiming, measure, type ResponseTrace, splitTokens } from "../src/measure.ts";
import { redact } from "../src/recorder.ts";
import { type RawFacts, readRaw, readUpdate, type Signal, type TimedSignal } from "../src/signals.ts";

const STATUS_KEY = "speedometer";
const DEFAULT_RECENT = 10;
const HISTORY_CAP = 1000;
const FLASH_MS = 500;
const LIVE_REFRESH_MS = 250;

const DATA_DIR = join(homedir(), ".pi");
const SETTINGS_PATH = join(DATA_DIR, "pi-speedometer.json");

/** Everything seen for the response in progress. */
interface Capture {
	turnStart: number;
	requestAt: number;
	requestSent: boolean;
	/** The provider has started to answer. */
	responding: boolean;
	/** Pi's cache warmer sent a request of its own while this one streamed. */
	warmed: boolean;
	retried: boolean;
	extrasAdded: boolean;
	signals: TimedSignal[];
	facts: Omit<RawFacts, "signals">;
	/** Raw events carried content, so Pi's normalized copies are ignored. */
	rawContent: boolean;
	live: LiveMeter;
	recording: unknown[];
}

const now = () => performance.now();

function loadExtrasSetting(): boolean {
	try {
		return (JSON.parse(readFileSync(SETTINGS_PATH, "utf8")) as { extras?: boolean }).extras !== false;
	} catch {
		return true;
	}
}

// These only ever show summaries of their thinking. Other models start as "real
// tokens" and are corrected after the first response that reports a reasoning count.
const alwaysSummarizes = (modelId: string) => /claude|gemini/i.test(modelId);

/** Pi's cache warmer repeats a request with the output capped at one token. */
const isCacheWarming = (payload: unknown) => {
	const p = (payload ?? {}) as Record<string, unknown>;
	// Some APIs raise the cap to their own minimum of 16.
	return ["max_tokens", "max_completion_tokens", "max_output_tokens"].some(
		(key) => typeof p[key] === "number" && p[key] <= 16,
	);
};

export default function (pi: ExtensionAPI) {
	const history: TurnStat[] = [];
	const calibrations = new Map<string, Calibration>();
	let recent = DEFAULT_RECENT;
	let extras = loadExtrasSetting();
	/** Cleared for the session when a provider rejects a changed request. */
	let extrasAccepted = true;
	let recordingPath: string | undefined;

	let capture: Capture | undefined;
	let pendingTurn: { stat: TurnStat; turnStart: number } | undefined;
	let session = new AbortController();
	let flashTimer: ReturnType<typeof setTimeout> | undefined;
	let liveTimer: ReturnType<typeof setInterval> | undefined;
	let liveText: string | undefined;

	const stopLive = () => {
		clearInterval(liveTimer);
		liveTimer = undefined;
		liveText = undefined;
	};
	const stopTimers = () => {
		stopLive();
		clearTimeout(flashTimer);
		flashTimer = undefined;
	};
	/** Timers can outlive a replaced session, whose context then throws. */
	const fromTimer = (work: () => void) => {
		try {
			work();
		} catch {
			stopTimers();
		}
	};

	const calibrationFor = (provider: string, model: string) => {
		const key = `${provider}/${model}`;
		let cal = calibrations.get(key);
		if (!cal) {
			cal = newCalibration(alwaysSummarizes(model));
			calibrations.set(key, cal);
		}
		return cal;
	};

	const newCapture = (ctx: ExtensionContext, turnStart: number): Capture => ({
		turnStart,
		requestAt: turnStart,
		requestSent: false,
		responding: false,
		warmed: false,
		retried: false,
		extrasAdded: false,
		signals: [],
		facts: {},
		rawContent: false,
		live: new LiveMeter(calibrationFor(ctx.model?.provider ?? "", ctx.model?.id ?? "")),
		recording: [],
	});

	const paint = (ctx: ExtensionContext, speed: number, text: string, flash = false) => {
		const { theme } = ctx.ui;
		const [lit, unlit] = gauge(speed);
		ctx.ui.setStatus(
			STATUS_KEY,
			flash
				? theme.fg("accent", `${lit}${unlit} ${text}`)
				: `${theme.fg("accent", lit)}${theme.fg("dim", `${unlit} ${text}`)}`,
		);
	};

	const showTurn = (ctx: ExtensionContext, stat: TurnStat, flash: boolean) => {
		if (!ctx.hasUI) return;
		const avg = averages(history).get(keyOf(stat));
		const speed = shownTps(stat, avg);
		const text = formatTurn(stat, avg);
		clearTimeout(flashTimer);
		flashTimer = undefined;
		paint(ctx, speed, text, flash);
		if (flash) flashTimer = setTimeout(() => fromTimer(() => showTurn(ctx, stat, false)), FLASH_MS);
	};

	const showLive = (ctx: ExtensionContext) => {
		const state = capture?.live.state(now());
		const text = state && formatLive(state);
		if (!state || !text || text === liveText) return;
		liveText = text;
		paint(ctx, "tps" in state ? (state.tps ?? NaN) : NaN, text);
	};

	const addSignals = (current: Capture, signals: readonly Signal[], t: number, ctx: ExtensionContext) => {
		if (!signals.length) return;
		for (const signal of signals) {
			const timed = { ...signal, t };
			current.signals.push(timed);
			current.live.add(timed);
		}
		if (liveTimer || !ctx.hasUI) return;
		clearTimeout(flashTimer);
		liveTimer = setInterval(() => fromTimer(() => showLive(ctx)), LIVE_REFRESH_MS);
	};

	const record = (current: Capture, entry: Record<string, unknown>) => {
		if (recordingPath) current.recording.push(entry);
	};

	const lookUpOnOpenRouter = async (
		ctx: ExtensionContext,
		model: NonNullable<ExtensionContext["model"]>,
		id: string,
		stat: TurnStat,
		trace: ResponseTrace,
	) => {
		const { signal } = session;
		try {
			const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
			if (!auth.ok || !auth.apiKey) return;
			const found = await lookUpGeneration(id, auth.apiKey, signal);
			if (!found || signal.aborted) return;
			if (found.host) stat.host = found.host;
			// Its first-token time may not count hidden reasoning, so keep our own speed there.
			if (found.server && splitTokens(trace).hidden === 0) stat.speed = applyServerTiming(stat.speed, trace, found.server);
			if (history.at(-1) === stat && !liveTimer) showTurn(ctx, stat, false);
		} catch {
			// Optional detail. The client's own measurement is already on screen.
		}
	};

	pi.on("session_start", async (_event, ctx) => {
		session.abort();
		session = new AbortController();
		history.length = 0;
		capture = undefined;
		pendingTurn = undefined;
		stopTimers();
		if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		session.abort();
		stopTimers();
		if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
	});

	pi.on("turn_start", async (_event, ctx) => {
		pendingTurn = undefined;
		capture = newCapture(ctx, now());
	});

	pi.on("before_provider_request", (event, ctx) => {
		if (!ctx.model) return;
		// Cache warming gets the same settings, so it repeats the request it is warming.
		const payload =
			extras && extrasAccepted && supportsExtras(VERSION) ? addExtras(ctx.model, event.payload) : undefined;
		if (!capture) return payload;
		if (capture.requestSent && (capture.responding || isCacheWarming(event.payload))) {
			capture.warmed = true;
			return payload;
		}
		// Pi can rebuild and resend a request, so measure only the last one.
		if (capture.requestSent) capture = newCapture(ctx, capture.turnStart);
		capture.requestSent = true;
		capture.extrasAdded = payload !== undefined;
		capture.requestAt = now();
		return payload;
	});

	pi.on("after_provider_response", (event) => {
		if (!capture || capture.warmed) return;
		record(capture, { t: now(), kind: "http", status: event.status });
		if (event.status < 400) capture.responding = true;
		else capture.retried = true;
	});

	pi.on("provider_stream_event", (event, ctx) => {
		if (!capture) return;
		const t = now();
		const facts = readRaw(event.api, event.data);
		record(capture, { t, kind: "raw", api: event.api, data: recordingPath && redact(event.data) });
		if (!facts) return;
		capture.responding = true;
		if (capture.warmed) {
			// Raw events from the warming request look the same as ours, so take
			// content from Pi's own events, which only cover this response.
			addSignals(capture, facts.signals.filter((s) => s.kind === "hidden"), t, ctx);
			return;
		}
		const { signals, ...rest } = facts;
		for (const [key, value] of Object.entries(rest)) {
			if (value !== undefined) Object.assign(capture.facts, { [key]: value });
		}
		if (signals.length) capture.rawContent = true;
		addSignals(capture, signals, t, ctx);
	});

	pi.on("message_update", (event, ctx) => {
		if (!capture || (capture.rawContent && !capture.warmed)) return;
		const t = now();
		capture.responding = true;
		const api = event.message.role === "assistant" ? event.message.api : "";
		const signals = readUpdate(api, event.assistantMessageEvent);
		if (signals.length) record(capture, { t, kind: "update", signals });
		addSignals(capture, signals, t, ctx);
	});

	pi.on("message_end", (event, ctx) => {
		const msg = event.message;
		if (msg.role !== "assistant" || !capture) return;
		const endAt = now();
		const done = capture;
		capture = undefined;
		stopLive();

		if (recordingPath && done.recording.length) {
			const line = {
				version: 1,
				provider: msg.provider,
				api: msg.api,
				model: msg.model,
				thinkingLevel: ctx.thinkingLevel,
				stopReason: msg.stopReason,
				requestAt: done.requestAt,
				endAt,
				usage: redact(msg.usage),
				events: done.recording,
			};
			try {
				appendFileSync(recordingPath, `${JSON.stringify(line)}\n`);
			} catch (error) {
				recordingPath = undefined;
				if (ctx.hasUI) ctx.ui.notify(`Recording stopped: ${String(error)}`, "warning");
			}
		}

		const failed = !["stop", "length", "toolUse"].includes(msg.stopReason);
		if (failed && done.extrasAdded && blamesExtras(msg.errorMessage)) {
			extrasAccepted = false;
			if (ctx.hasUI) {
				ctx.ui.notify(
					"The provider rejected a speed setting that pi-speedometer added to your request. " +
						"The setting is now off for this session, so please try again. " +
						"To keep it off, run /speed extras off.",
					"warning",
				);
			}
		}
		if (failed || !msg.usage?.output || !done.signals.length) {
			// Partial counts would mislead, so go back to the last good result.
			const last = history.at(-1);
			if (last) showTurn(ctx, last, false);
			else if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
			return;
		}

		// Pi reports a missing reasoning count as 0 on some APIs, so only a raw 0 is trusted.
		const reasoning = done.facts.reasoning ?? (msg.usage.reasoning || undefined);
		const calibration = calibrationFor(msg.provider, msg.model);
		const trace: ResponseTrace = {
			requestAt: done.requestAt,
			endAt,
			signals: done.signals,
			output: msg.usage.output + (done.facts.outputExcludesReasoning ? (reasoning ?? 0) : 0),
			reasoning,
			server: done.facts.server,
			retried: done.retried,
			thinkingIsSummary: calibration.alwaysSummarizes,
		};
		learn(calibration, trace);

		const stat: TurnStat = {
			provider: msg.provider,
			model: msg.responseModel ?? msg.model,
			host: done.facts.host,
			input: msg.usage.input,
			cacheRead: msg.usage.cacheRead,
			cacheWrite: msg.usage.cacheWrite,
			output: trace.output,
			reasoning,
			speed: measure(trace),
			promptMs: done.facts.server?.promptMs,
			queueMs: done.facts.server?.queueMs,
		};
		history.push(stat);
		if (history.length > HISTORY_CAP) history.shift();
		pendingTurn = { stat, turnStart: done.turnStart };
		showTurn(ctx, stat, true);

		// Skipped without a UI, where waiting for the answer would delay exit.
		const { model } = ctx;
		if (extras && ctx.hasUI && model?.provider === msg.provider && canLookUp(model, msg.responseId)) {
			void lookUpOnOpenRouter(ctx, model, msg.responseId!, stat, trace);
		}
	});

	pi.on("turn_end", (_event, ctx) => {
		capture = undefined;
		stopLive();
		if (!pendingTurn) return;
		const { stat, turnStart } = pendingTurn;
		pendingTurn = undefined;
		stat.totalMs = now() - turnStart;
		// Keep the highlight going if it is still on screen.
		showTurn(ctx, stat, flashTimer !== undefined);
	});

	pi.registerCommand("speed", {
		description:
			"Inference speed: recent turns and averages. Subcommands: <n>, clear, csv, record, extras on|off",
		handler: async (args, ctx) => {
			const [sub = "", value, ...tail] = (args ?? "").trim().toLowerCase().split(/\s+/);
			const unknown = () => ctx.ui.notify(`Unknown subcommand: ${args.trim()}`, "warning");
			if (tail.length || (value !== undefined && sub !== "extras")) return unknown();

			switch (sub) {
				case "clear":
					history.length = 0;
					pendingTurn = undefined;
					stopTimers();
					ctx.ui.setStatus(STATUS_KEY, undefined);
					ctx.ui.notify("Speed history cleared.", "info");
					return;

				case "csv": {
					if (!history.length) {
						ctx.ui.notify("No turns to export.", "info");
						return;
					}
					const path = join(DATA_DIR, `pi-speedometer-${Date.now()}.csv`);
					mkdirSync(dirname(path), { recursive: true });
					writeFileSync(path, formatCsv(history));
					ctx.ui.notify(`Wrote ${history.length} turns to ${path}`, "info");
					return;
				}

				case "record":
					if (recordingPath) {
						ctx.ui.notify(`Recording stopped. Saved to ${recordingPath}`, "info");
						recordingPath = undefined;
						return;
					}
					recordingPath = join(DATA_DIR, "pi-speedometer-recordings", `${Date.now()}.jsonl`);
					mkdirSync(dirname(recordingPath), { recursive: true });
					ctx.ui.notify(
						`Recording stream timings to ${recordingPath}\n` +
							"Only event types, times, text lengths and token counts are saved, never text. " +
							"Run /speed record again to stop.",
						"info",
					);
					return;

				case "extras":
					if (value === "on" || value === "off") {
						extras = value === "on";
						extrasAccepted = true;
						mkdirSync(DATA_DIR, { recursive: true });
						writeFileSync(SETTINGS_PATH, `${JSON.stringify({ extras }, null, 2)}\n`);
					} else if (value !== undefined) {
						return unknown();
					}
					ctx.ui.notify(
						`Speed extras are ${!extras ? "off" : extrasAccepted ? "on" : "paused for this session after a rejected request"}.\n` +
							(supportsExtras(VERSION) ? "" : "Pi 1.6.1 or later is needed for the Anthropic and Fireworks settings.\n") +
							"  Anthropic: asks for live token counts during thinking (beta header)\n" +
							"  Fireworks: asks for server timings in the response\n" +
							"  OpenRouter: looks up each response's host and generation time afterwards\n" +
							"Your prompts and messages are never changed. Use /speed extras on|off.",
						"info",
					);
					return;
			}

			if (/^\d+$/.test(sub)) {
				const n = parseInt(sub, 10);
				if (n < 1) {
					ctx.ui.notify("n must be ≥ 1", "warning");
					return;
				}
				recent = n;
			} else if (sub) {
				return unknown();
			}
			ctx.ui.notify(history.length ? formatReport(history, recent) : "No turns yet.", "info");
		},
	});
}
