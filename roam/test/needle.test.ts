import assert from "node:assert/strict";
import { it } from "node:test";
import { LiveMeter, newCalibration } from "../../src/live.ts";
import { TICK_MS } from "../contract.ts";
import { Needle } from "../needle.ts";

const TOKENS = 4;
const CHUNK = { kind: "content", channel: "text", size: { latin: TOKENS * 4, cjk: 0 } } as const;

/** The time between chunks that were held back, once they are released. */
const RELEASE_MS = 8;

/** What the gauge shows at each tick while a model writes at `rate`, its text held back in each of `holds`. */
function shown(
	seconds: number,
	rate: (t: number) => number,
	holds: readonly (readonly [from: number, to: number])[] = [],
	usual?: number,
) {
	const meter = new LiveMeter(newCalibration(false));
	const needle = new Needle(usual);
	const readings: (number | null)[] = [];
	let due = 0;
	let arrived = 0;
	for (let now = TICK_MS; now <= seconds * 1000; now += TICK_MS) {
		for (;;) {
			const hold = holds.find(([from, to]) => due >= from && due < to);
			const t = Math.max(hold?.[1] ?? due, arrived + RELEASE_MS);
			if (t > now) break;
			meter.add({ ...CHUNK, t });
			arrived = t;
			due += (TOKENS / rate(due)) * 1000;
		}
		readings.push(needle.read(now, meter.state(now), meter.tokens));
	}
	return readings;
}
const numbers = (readings: readonly (number | null)[]) => readings.filter((tps) => tps !== null);
const jump = (readings: readonly number[]) =>
	Math.max(...readings.slice(1).map((tps, i) => Math.abs(tps - readings[i]!)));

it("shows a steady model's speed", () => {
	for (const tps of numbers(shown(8, () => 130))) assert.ok(Math.abs(tps - 130) < 12, `${tps}`);
});

it("stays calm through short waits", () => {
	const waits = [
		[2000, 3200],
		[5000, 5700],
	] as const;
	const readings = numbers(shown(10, () => 130, waits, 130));
	assert.ok(Math.max(...readings) < 170, `${Math.max(...readings)}`);
	assert.ok(Math.min(...readings) > 90, `${Math.min(...readings)}`);
	assert.ok(jump(readings) < 20, `${jump(readings)}`);
});

it("does not take text released after a long wait for speed", () => {
	const waits = [
		[2000, 4600],
		[8000, 18_000],
	] as const;
	const readings = shown(26, () => 130, waits, 130);
	assert.ok(!readings.slice(1).includes(null), "it goes blank");
	assert.ok(Math.max(...numbers(readings)) < 150, `${Math.max(...numbers(readings))}`);
	assert.ok(jump(numbers(readings)) < 40, `${jump(numbers(readings))}`);
});

it("falls while a model is really stuck, then comes back without a spike", () => {
	const stuck = [4000, 9000] as const;
	const readings = shown(15, (t) => (t >= stuck[0] && t < stuck[1] ? 0.8 : 130), [], 130);
	assert.ok(readings[stuck[1] / TICK_MS - 1]! < 15, `${readings[stuck[1] / TICK_MS - 1]}`);
	assert.ok(Math.max(...numbers(readings)) < 150);
	assert.ok(readings.at(-1)! > 115, `${readings.at(-1)}`);
});

it("follows a real change of pace within a few seconds", () => {
	const readings = shown(12, (t) => (t < 6000 ? 130 : 40));
	assert.ok(Math.abs(readings[6000 / TICK_MS - 1]! - 130) < 12);
	assert.ok(readings[10_500 / TICK_MS - 1]! < 50, `${readings[10_500 / TICK_MS - 1]}`);
});

it("starts from the usual speed, and drops it when this response is different", () => {
	const readings = numbers(shown(9, () => 60, [], 180));
	assert.ok(readings[0]! > 120, `${readings[0]}`);
	assert.ok(Math.abs(readings.at(-1)! - 60) < 5, `${readings.at(-1)}`);
});

it("does not count thinking the provider doesn't count as slow output", () => {
	const meter = new LiveMeter(newCalibration(true));
	const needle = new Needle();
	meter.add({ kind: "open", t: 0 });
	for (let now = TICK_MS; now <= 5000; now += TICK_MS) {
		assert.equal(needle.read(now, meter.state(now), meter.tokens), null);
	}
	let last: number | null = null;
	for (let now = 5000 + TICK_MS; now <= 8000; now += TICK_MS) {
		for (let t = now - TICK_MS + 40; t <= now; t += 40) meter.add({ ...CHUNK, t });
		last = needle.read(now, meter.state(now), meter.tokens) ?? last;
		if (last !== null) assert.ok(last > 80, `${last}`);
	}
	assert.ok(last !== null);
});

it("holds steady between irregular counts of hidden thinking, and still follows them", () => {
	const meter = new LiveMeter(newCalibration(true));
	const needle = new Needle(143);
	const counts = new Map([
		[1500, 90],
		[5000, 210],
		[6000, 60],
		[10_000, 240],
	]);
	meter.add({ kind: "open", t: 0 });
	const readings: number[] = [];
	for (let now = TICK_MS; now <= 13_000; now += TICK_MS) {
		const tokens = counts.get(now);
		if (tokens !== undefined) meter.add({ kind: "hidden", tokens, t: now });
		const tps = needle.read(now, meter.state(now), meter.tokens);
		if (tps !== null) readings.push(tps);
	}
	assert.ok(Math.min(...readings) > 55, `${Math.min(...readings)}`);
	assert.ok(Math.abs(readings.at(-1)! - 60) < 5, `${readings.at(-1)}`);
});
