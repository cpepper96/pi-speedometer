// Measures one conversation's responses with the same code as the pi extension and keeps what the page shows.
import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-roam/v1/worker";
import { addExtras, blamesExtras } from "../src/extras.ts";
import { type Calibrations, LiveMeter, learn } from "../src/live.ts";
import { billedTokens, measure, type ResponseTrace } from "../src/measure.ts";
import { type RawFacts, readRaw, readUpdate, type Signal, type TimedSignal } from "../src/signals.ts";
import { EMPTY, LAPS_MAX, type Lap, type Live, type Reading, SAMPLES_MAX, TICK_MS } from "./contract.ts";
import type { Watcher } from "./tap.ts";

/** What the conversations of a session share. */
export interface MeterHost {
	readonly calibrations: Calibrations;
	/** The provider's name as people know it. */
	providerName(id: string): string;
	/** Whether requests may be changed to get better data. */
	extras(): boolean;
	refuseExtras(): void;
	publish(reading: Reading): void;
	readonly now?: () => number;
}

type SentModel = Parameters<Watcher["payload"]>[1];

export class ConversationMeter {
	#reading: Reading;
	#current: ResponseMeter | undefined;
	readonly #host: MeterHost;

	constructor(host: MeterHost, laps: readonly Lap[] = []) {
		this.#host = host;
		this.#reading = { ...EMPTY, laps: [...laps] };
	}

	get reading(): Reading {
		return this.#reading;
	}

	watch(model: SentModel): Watcher {
		this.#current?.stop();
		const response: ResponseMeter = new ResponseMeter(this.#host, model, {
			live: (live) => {
				if (this.#current === response) this.#set({ live });
			},
			done: (lap, extrasRefused) => {
				// A newer request took over.
				if (this.#current !== response) return;
				this.#current = undefined;
				const { laps } = this.#reading;
				const next = lap === undefined ? laps : [...laps, { ...lap, id: (laps.at(-1)?.id ?? 0) + 1 }];
				this.#set({
					live: null,
					laps: next.slice(-LAPS_MAX),
					extrasRefused: extrasRefused || this.#reading.extrasRefused,
				});
			},
		});
		this.#current = response;
		response.start();
		return response;
	}

	stop(): void {
		this.#current?.stop();
		this.#current = undefined;
	}

	#set(change: Partial<Reading>): void {
		this.#reading = { ...this.#reading, ...change };
		this.#host.publish(this.#reading);
	}
}

interface Told {
	live(live: Live): void;
	done(lap: Omit<Lap, "id"> | undefined, extrasRefused: boolean): void;
}

const orNull = (n: number | undefined): number | null => (n !== undefined && Number.isFinite(n) ? n : null);
const rounded = (n: number) => Math.round(n * 10) / 10;

/** One request and the response to it. */
class ResponseMeter implements Watcher {
	readonly #host: MeterHost;
	readonly #model: SentModel;
	readonly #told: Told;
	readonly #now: () => number;
	readonly #provider: string;
	readonly #live: LiveMeter;
	readonly #signals: TimedSignal[] = [];
	readonly #facts: Omit<RawFacts, "signals"> = {};
	#samples: (number | null)[] = [];
	#requestAt: number;
	#retried = false;
	#rawContent = false;
	#extrasAdded = false;
	#timer: ReturnType<typeof setInterval> | undefined;

	constructor(host: MeterHost, model: SentModel, told: Told) {
		this.#host = host;
		this.#model = model;
		this.#told = told;
		this.#now = host.now ?? (() => performance.now());
		this.#requestAt = this.#now();
		this.#provider = host.providerName(model.provider);
		this.#live = new LiveMeter(host.calibrations.of(model.provider, model.id));
	}

	start(): void {
		this.#timer = setInterval(() => this.#tick(), TICK_MS);
		this.#timer.unref?.();
		this.#tick();
	}

	stop(): void {
		clearInterval(this.#timer);
	}

	payload(payload: unknown, model: SentModel): unknown {
		const changed = this.#host.extras() ? addExtras(model, payload) : undefined;
		this.#extrasAdded = changed !== undefined;
		this.#retried = false;
		this.#requestAt = this.#now();
		return changed;
	}

	response(status: number): void {
		if (status >= 400) this.#retried = true;
	}

	raw(data: unknown, model: SentModel): void {
		const facts = readRaw(model.api, data);
		if (facts === undefined) return;
		const { signals, ...rest } = facts;
		for (const [key, value] of Object.entries(rest)) {
			if (value !== undefined) Object.assign(this.#facts, { [key]: value });
		}
		if (signals.length > 0) this.#rawContent = true;
		this.#add(signals);
	}

	event(event: AssistantMessageEvent): void {
		if (event.type === "done") this.#finish(event.message);
		else if (event.type === "error") this.#finish(event.error);
		// Providers whose raw events are read above would count twice.
		else if (!this.#rawContent) this.#add(readUpdate(this.#model.api, event));
	}

	#add(signals: readonly Signal[]): void {
		const t = this.#now();
		for (const signal of signals) {
			const timed = { ...signal, t };
			this.#signals.push(timed);
			this.#live.add(timed);
		}
	}

	#tick(): void {
		const state = this.#live.state(this.#now());
		const tps = "tps" in state ? orNull(state.tps) : null;
		const shown = tps === null ? null : rounded(tps);
		// The wait for the first token says nothing about speed, so the history starts after it.
		if (state.phase !== "waiting") this.#samples = [...this.#samples, shown].slice(-SAMPLES_MAX);
		const { tokens, ms } = this.#live.progress();
		this.#told.live({
			phase: state.phase,
			provider: this.#provider,
			model: this.#model.id,
			tps: shown,
			phaseMs: "ms" in state ? Math.round(state.ms) : 0,
			tokens: rounded(tokens),
			ms: Math.round(ms),
			samples: this.#samples,
		});
	}

	#finish(message: AssistantMessage): void {
		this.stop();
		const failed = !["stop", "length", "toolUse"].includes(message.stopReason);
		const refused = failed && this.#extrasAdded && blamesExtras(message.errorMessage);
		if (refused) this.#host.refuseExtras();
		// Partial counts would mislead, so a failed response is no result.
		if (failed || !message.usage.output || this.#signals.length === 0) {
			this.#told.done(undefined, refused);
			return;
		}

		const { output, reasoning } = billedTokens(message.usage, this.#facts);
		const calibration = this.#host.calibrations.of(this.#model.provider, this.#model.id);
		const trace: ResponseTrace = {
			requestAt: this.#requestAt,
			endAt: this.#now(),
			signals: this.#signals,
			output,
			reasoning,
			server: this.#facts.server,
			retried: this.#retried,
			thinkingIsSummary: calibration.alwaysSummarizes,
		};
		learn(calibration, trace);
		const speed = measure(trace);
		this.#told.done(
			{
				provider: this.#provider,
				model: this.#model.id,
				host: this.#facts.host ?? "",
				speed: speed.method === undefined ? null : { method: speed.method, tokens: speed.tokens, ms: speed.ms },
				output,
				reasoning: orNull(reasoning),
				ttftMs: orNull(speed.ttftMs),
				firstOutputMs: orNull(speed.firstOutputMs),
				firstOutputEstimated: speed.firstOutputEstimated === true,
				samples: this.#samples,
			},
			refused,
		);
	}
}
