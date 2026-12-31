import assert from "node:assert/strict";
import { test } from "node:test";
import { averages, formatCsv, formatReport, formatTurn, type TurnStat } from "../src/format.ts";

const turn = (over: Partial<TurnStat> = {}): TurnStat => ({
	provider: "p", model: "m", input: 1000, cacheRead: 0, cacheWrite: 0, output: 200,
	speed: { method: "streamed", tokens: 200, ms: 2000, ttftMs: 520, firstOutputMs: 520 },
	...over,
});

test("marks estimates, and only estimates, with a tilde", () => {
	assert.equal(formatTurn(turn({ totalMs: 2600 })), "100.0 tok/s  ttft 520ms  total 2.6s");
	const hidden = turn({ speed: { method: "estimated", tokens: 200, ms: 2000, ttftMs: 6500, firstOutputMs: 500, firstOutputEstimated: true } });
	assert.equal(formatTurn(hidden), "~100.0 tok/s  ttft 6500ms  first output ~500ms");
});

test("a reply too short to time shows the average instead, and says so", () => {
	const short = turn({ output: 20, speed: { tokens: 0, ms: 0, ttftMs: 300 } });
	assert.equal(formatTurn(short), "— tok/s (too short to time)  ttft 300ms");
	const average = averages([turn(), short]).get("p/m");
	assert.equal(formatTurn(short, average), "avg 100.0 tok/s (last reply too short to time)  ttft 300ms");
	assert.equal(formatTurn({ ...short, output: 688 }), "— tok/s (arrived all at once)  ttft 300ms");
});

test("averages the same model separately for each provider and host", () => {
	const at = (tokens: number, over: Partial<TurnStat>) => turn({ ...over, speed: { method: "streamed", tokens, ms: 1000 } });
	const report = formatReport([at(100, {}), at(300, {}), at(500, { provider: "q" }), at(700, { host: "H" })], 10);
	assert.match(report, /\[p\/m\] 200\.0 tok\/s {2}2 of 2/);
	assert.match(report, /\[q\/m\] 500\.0 tok\/s {2}1 of 1/);
	assert.match(report, /\[p\/m @ H\] 700\.0 tok\/s {2}1 of 1/);
});

test("quotes CSV values that need it", () => {
	const row = formatCsv([turn({ host: 'a,"b"' })]).split("\n")[1]!;
	assert.ok(row.startsWith('p,m,"a,""b""",streamed,100,200,2000,'), row);
});
