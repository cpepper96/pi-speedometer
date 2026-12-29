import assert from "node:assert/strict";
import { test } from "node:test";
import { formatLive } from "../src/format.ts";
import { Calibrations, LiveMeter, learn, newCalibration } from "../src/live.ts";
import type { ResponseTrace } from "../src/measure.ts";
import { anthropic, completions, type Event, play, responses } from "./streams.ts";

function liveAt(t: number, trace: ResponseTrace, cal = newCalibration(false)) {
	const meter = new LiveMeter(cal);
	for (const s of trace.signals) if (s.t <= t) meter.add(s);
	return formatLive(meter.state(t));
}

test("shows the speed while text streams, then says when it stalls", () => {
	const { trace } = play("openai-completions", {}, completions());
	assert.equal(liveAt(400, trace), undefined);
	assert.equal(liveAt(2000, trace), "~100.0 tok/s");
	assert.equal(liveAt(32_500, trace), "no output for 30s");
});

test("follows a provider that slows down", () => {
	const fast = completions({ visible: 300 }).slice(0, -1);
	const slow = completions({ visible: 60, tps: 20 }).map(([t, data]): Event => [t + 3000, data]);
	const { trace } = play("openai-completions", {}, [...fast, ...slow]);
	assert.equal(liveAt(3500, trace), "~100.0 tok/s");
	assert.equal(liveAt(6500, trace), "~20.0 tok/s");
});

test("shows a speed for hidden thinking only when the provider streams counts", () => {
	const o = { reasoning: 600 };
	const block = anthropic({ ...o, counts: true });
	const nextBlock = block.map(([t, data]): Event => [t + 8000, data]);
	const counted = play("anthropic-messages", o, [...block, ...nextBlock]).trace;
	assert.equal(liveAt(4500, counted, newCalibration(true)), "thinking 4s  ~400 tok  ~100.0 tok/s");
	assert.equal(liveAt(12_500, counted, newCalibration(true)), "thinking 4s  ~400 tok  ~100.0 tok/s");
	assert.equal(liveAt(3500, play("openai-responses", o, responses(o)).trace), "thinking 3s");
});

test("one reply is enough to match what the model bills, also after the session sleeps", () => {
	const { trace } = play("openai-completions", {}, completions(), { output: 100, reasoning: 0 });
	const awake = new Calibrations();
	learn(awake.of("p", "m"), trace);
	const saved = new Calibrations(JSON.parse(JSON.stringify(awake.entries())));
	assert.equal(liveAt(2000, trace, saved.of("p", "m")), "~50.0 tok/s");
});

test("learns that a model only summarizes its thinking, so a summary shows no speed", () => {
	const o = { reasoning: 600 };
	const summary = "A summary that streams for a while. ".repeat(3);
	const { trace } = play("anthropic-messages", o, anthropic({ ...o, summary }));
	const visible = play("openai-completions", o, completions({ ...o, showReasoning: true })).trace;
	const cal = newCalibration(false);
	learn(cal, trace);
	assert.equal(liveAt(3000, visible, cal), "thinking 2s");
	learn(cal, visible);
	assert.equal(liveAt(3000, visible, cal), "~100.0 tok/s");
});
