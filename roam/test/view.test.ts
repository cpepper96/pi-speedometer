import assert from "node:assert/strict";
import { it } from "node:test";
import { EMPTY, type Lap, type Live } from "../contract.ts";
import { leadOf, scaleFor, speedText, viewOf } from "../view.ts";

const lap = (id: number, tokens: number, ms: number, model = "m"): Lap => ({
	id,
	provider: "p",
	model,
	host: "",
	speed: { method: "streamed", tokens, ms },
	output: tokens,
	reasoning: null,
	ttftMs: 100,
	firstOutputMs: 100,
	firstOutputEstimated: false,
	samples: [],
});
const live: Live = {
	phase: "output",
	provider: "p",
	model: "m",
	tps: 90,
	phaseMs: 0,
	tokens: 180,
	ms: 2000,
	samples: [90],
};

it("shows nothing before the first response", () => assert.equal(viewOf(EMPTY), undefined));

it("compares a live response with the same model's earlier ones", () => {
	const view = viewOf({ ...EMPTY, live, laps: [lap(1, 100, 1000), lap(2, 900, 3000), lap(3, 5000, 1000, "other")] })!;
	assert.equal(view.best, 300);
	// All tokens over all the time, so a short answer doesn't count as much as a long one.
	assert.equal(view.average, 250);
	assert.equal(view.id, 4);
	assert.ok(view.estimated);
	assert.equal(leadOf(view.best!, view), 420);
});

it("does not race a finished response against itself", () => {
	const view = viewOf({ ...EMPTY, laps: [lap(1, 100, 1000)] })!;
	assert.deepEqual([view.phase, view.tps, view.best, view.average, view.estimated], ["done", 100, null, null, false]);
});

it("leaves room above the fastest speed", () => {
	assert.deepEqual([10, 95, 96, 20_001].map(scaleFor), [50, 100, 200, 30_000]);
});

it("marks estimates", () => {
	assert.deepEqual([speedText(null, true), speedText(12.34, true), speedText(1234.5, false)], ["–", "~12.3", "1,235"]);
});
