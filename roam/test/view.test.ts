import assert from "node:assert/strict";
import { it } from "node:test";
import { EMPTY, type Lap, type Live } from "../contract.ts";
import { viewOf } from "../view.ts";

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
	peak: 0,
});
const live: Live = {
	phase: "output",
	provider: "p",
	model: "m",
	tps: 90,
	phaseMs: 0,
	tokens: 180,
	peak: 90,
};

it("compares a live response with the same model's earlier ones", () => {
	const view = viewOf({ ...EMPTY, live, laps: [lap(1, 100, 1000), lap(2, 900, 3000), lap(3, 5000, 1000, "other")] })!;
	assert.equal(view.best, 300);
	// All tokens over all the time, so a short answer doesn't count as much as a long one.
	assert.equal(view.average, 250);
	assert.ok(view.estimated);
	assert.equal(view.tokens, 180);
	assert.equal(view.max, 500);
});

it("does not compare a finished response with itself", () => {
	const view = viewOf({ ...EMPTY, laps: [lap(1, 100, 1000)] })!;
	assert.deepEqual([view.phase, view.tps, view.best, view.average, view.estimated], ["done", 100, null, null, false]);
});
