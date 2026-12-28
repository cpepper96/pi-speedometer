// The plugin in a real Pi Roam server, with a session's worker and a provider whose speed is known.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner as machineOwner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { lapTps } from "../view.ts";
import { type FakeProvider, fakeProvider } from "./provider.ts";
import { addModels, newSession, pickModel, piOf, reading, repositoryCopy, say, type World } from "./world.ts";

let world: World;
let fake: FakeProvider;
let models: Awaited<ReturnType<typeof addModels>>;
let copy: string;

before(async () => {
	copy = await repositoryCopy();
	fake = await fakeProvider();
	const t = await testServer({ plugins: [copy] }, context);
	world = { t, owner: await machineOwner(t, context), pi: await piOf(t) };
	models = await addModels(world, fake.url);
});

after(async () => {
	await world?.t.close(context);
	await fake?.close();
	if (copy !== undefined) await rm(copy, { recursive: true, force: true });
});

const near = (actual: number | null, expected: number, share: number) =>
	assert.ok(actual !== null && Math.abs(actual - expected) <= expected * share, `${actual} is not near ${expected}`);

it("follows an answer live and times it", async () => {
	await pickModel(world, models.plain);
	fake.answer({ rate: 100, visible: 250 });
	const session = await newSession(world, "Plain");
	await say(world, session, "Go");
	const during = await reading(world, session, ({ live }) => live !== null && live.samples.length > 6, "a live speed");
	assert.equal(during.live!.phase, "output");
	assert.ok(during.live!.tps !== null && during.live!.tps > 40 && during.live!.tps < 250, `${during.live!.tps}`);
	const { laps, live } = await reading(world, session, (r) => r.live === null && r.laps.length === 1, "the result");
	assert.equal(live, null);
	assert.equal(laps[0]!.speed!.method, "streamed");
	assert.equal(laps[0]!.output, 250);
	near(lapTps(laps[0]!), 100, 0.05);
});

it("counts hidden thinking", async () => {
	await pickModel(world, models.thinker);
	fake.answer({ rate: 200, hidden: 300, visible: 100 });
	const session = await newSession(world, "Hidden");
	await say(world, session, "Go");
	await reading(world, session, ({ live }) => live?.phase === "thinking", "the thinking");
	const { laps } = await reading(world, session, (r) => r.laps.length === 1, "the result");
	assert.equal(laps[0]!.speed!.method, "boundary");
	assert.equal(laps[0]!.reasoning, 300);
	near(lapTps(laps[0]!), 200, 0.05);
});

it("keeps the conversation's earlier answers", async () => {
	await pickModel(world, models.plain);
	fake.answer({ rate: 200, visible: 120 }, { rate: 400, visible: 200 });
	const session = await newSession(world, "Two");
	await say(world, session, "Go");
	await reading(world, session, (r) => r.laps.length === 1, "the first");
	await say(world, session, "Again");
	const { laps } = await reading(world, session, (r) => r.laps.length === 2, "the second");
	assert.deepEqual(
		laps.map(({ id }) => id),
		[1, 2],
	);
	near(lapTps(laps[0]!), 200, 0.06);
	near(lapTps(laps[1]!), 400, 0.06);
});
