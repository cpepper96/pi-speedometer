import assert from "node:assert/strict";
import { test } from "node:test";
import { formatLive } from "../src/format.ts";
import { Calibrations, LiveMeter, learn, newCalibration } from "../src/live.ts";
import { anthropic, completions, play, responses } from "./streams.ts";

const close = (actual: number | undefined, expected: number, share: number) =>
	assert.ok(actual !== undefined && Math.abs(actual - expected) <= expected * share, `got ${actual}, wanted ${expected}`);

test("shows live speed while text streams", () => {
	const { trace } = play("openai-completions", {}, completions());
	const meter = new LiveMeter(newCalibration(false));
	assert.equal(meter.state(0).phase, "waiting");
	for (const s of trace.signals) meter.add(s);
	const state = meter.state(trace.endAt);
	assert.equal(state.phase, "output");
	close(state.phase === "output" ? state.tps : undefined, 100, 0.02);
});

test("shows live speed during hidden thinking when counts are streamed", () => {
	const o = { reasoning: 600 };
	const { trace } = play("anthropic-messages", o, anthropic({ ...o, counts: true }));
	const meter = new LiveMeter(newCalibration(true));
	for (const s of trace.signals.filter((s) => s.t <= 4500)) meter.add(s);
	assert.equal(formatLive(meter.state(5000)), "thinking 4s  ~400 tok  ~100.0 tok/s");
});

test("claims no speed during hidden thinking without counts", () => {
	const o = { reasoning: 600 };
	const { trace } = play("openai-responses", o, responses(o));
	const meter = new LiveMeter(newCalibration(false));
	meter.add(trace.signals[0]!);
	assert.equal(formatLive(meter.state(3500)), "thinking 3s");
});

test("learns a model's tokenizer from exact counts", () => {
	// The model packs 4 characters into a token, but bills half as many tokens.
	const { trace } = play("openai-completions", {}, completions(), { output: 100, reasoning: 0 });
	const cal = newCalibration(false);
	for (let i = 0; i < 6; i++) learn(cal, trace);
	close(cal.factor.prose, 0.5, 0.02);
	assert.equal(cal.factor.cjk, 1);
});

test("learns whether thinking text is a summary", () => {
	const hidden = { reasoning: 600 };
	const cal = newCalibration(false);
	learn(cal, play("anthropic-messages", hidden, anthropic(hidden)).trace);
	assert.equal(cal.thinkingIsSummary, true);
	const shown = play("openai-completions", hidden, completions({ ...hidden, showReasoning: true })).trace;
	learn(cal, shown);
	assert.equal(cal.thinkingIsSummary, false);
	const claude = newCalibration(true);
	learn(claude, shown);
	assert.equal(claude.thinkingIsSummary, true);
});

test("says so when output stalls", () => {
	const { trace } = play("openai-completions", {}, completions());
	const meter = new LiveMeter(newCalibration(false));
	for (const s of trace.signals) meter.add(s);
	assert.equal(formatLive(meter.state(trace.endAt + 30_000)), "no output for 30s");
});

test("takes a model's first exact count whole and keeps it", () => {
	const text = "x".repeat(400); // 100 tokens by the general guess
	const trace = {
		requestAt: 0,
		endAt: 1000,
		signals: [{ kind: "content" as const, channel: "text" as const, size: { latin: text.length, cjk: 0 }, t: 100 }],
		output: 150,
	};
	const first = new Calibrations();
	learn(first.of("p", "m"), trace);
	const kept = new Calibrations(JSON.parse(JSON.stringify(first.entries())));
	close(kept.of("p", "m").factor.prose, 1.5, 0.001);
	learn(kept.of("p", "m"), { ...trace, output: 170 });
	close(kept.of("p", "m").factor.prose, 1.6, 0.001);
});
