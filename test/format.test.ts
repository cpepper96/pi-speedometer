import assert from "node:assert/strict";
import { test } from "node:test";
import { averages, formatCsv, formatReport, formatTurn, gauge, type TurnStat } from "../src/format.ts";

const turn = (over: Partial<TurnStat> = {}): TurnStat => ({
	provider: "p", model: "m", input: 1000, cacheRead: 0, cacheWrite: 0, output: 200,
	speed: { method: "streamed", tokens: 200, ms: 2000, ttftMs: 520, firstOutputMs: 520 },
	...over,
});

test("marks estimates and nothing else with a tilde", () => {
	assert.equal(formatTurn(turn({ totalMs: 2600 })), "100.0 tok/s  ttft 520ms  total 2.6s");
	const hidden = turn({ speed: { method: "estimated", tokens: 200, ms: 2000, ttftMs: 6500, firstOutputMs: 500, firstOutputEstimated: true } });
	assert.equal(formatTurn(hidden), "~100.0 tok/s  ttft 6500ms  first output ~500ms");
});

test("shows prefill only when the server timed it", () => {
	assert.match(formatTurn(turn({ promptMs: 500 })), /prefill 2,000 tok\/s/);
});

test("falls back to the average after a reply too short to time", () => {
	const short = turn({ speed: { tokens: 0, ms: 0, ttftMs: 300 } });
	assert.equal(formatTurn(short), "— tok/s (too short to time)  ttft 300ms");
	const avg = averages([turn(), short]).get("p/m");
	assert.equal(formatTurn(short, avg), "avg 100.0 tok/s (last reply too short to time)  ttft 300ms");
});

test("keeps the same model on different providers and hosts apart", () => {
	const groups = averages([turn(), turn({ provider: "q" }), turn({ host: "H" }), turn()]);
	assert.deepEqual([...groups].map(([k, a]) => [k, a.turns]), [["p/m", 2], ["q/m", 1], ["p/m @ H", 1]]);
	assert.match(formatReport([turn()], 10), /\[p\/m; measured\]/);
});

test("quotes CSV values that need it", () => {
	const [header, row] = formatCsv([turn({ host: 'a,"b"' })]).split("\n");
	assert.ok(header!.startsWith("provider,model,host,method,tokPerSec,"));
	assert.ok(row!.startsWith('p,m,"a,""b""",streamed,100,200,2000,'));
});

test("the gauge lights a cell for any speed and fills at 300 tok/s", () => {
	assert.deepEqual(gauge(NaN), ["", "·".repeat(12)]);
	assert.equal(gauge(1)[0].length, 1);
	assert.equal(gauge(900)[0].length, 12);
});
