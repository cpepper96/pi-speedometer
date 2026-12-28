import assert from "node:assert/strict";
import { it } from "node:test";
import type { Models } from "@earendil-works/pi-roam/v1/worker";
import { Tap, type Watcher } from "../tap.ts";

type Message = Parameters<Tap<string>["expect"]>[1][number];
type Provider = ReturnType<Models["getProviders"]>[number];

const message = (): Message => ({ role: "user", content: "Go", timestamp: 0 });

/** A provider that calls back as a real one does; `call` makes a request through it. */
function setup(watcher: Partial<Watcher> = {}) {
	const sent: unknown[] = [];
	const events: unknown[] = [];
	const watched: string[] = [];
	const provider = {
		streamSimple(
			model: unknown,
			_context: unknown,
			options: Record<string, ((...a: unknown[]) => unknown) | undefined>,
		) {
			const stream = { push: (event: unknown) => events.push(event) };
			void (async () => {
				sent.push((await options.onPayload?.({ from: "pi" }, model)) ?? { from: "pi" });
				options.onProviderStreamEvent?.({ raw: 1 }, model);
				stream.push({ type: "done" });
			})();
			return stream;
		},
	};
	const original = provider.streamSimple;
	const models = { getProviders: () => [provider as unknown as Provider] } as unknown as Models;
	const tap = new Tap<string>((key) => {
		watched.push(key);
		return { payload: () => undefined, response() {}, raw() {}, event() {}, ...watcher };
	});
	const call = async (messages: Message[], options = {}) => {
		provider.streamSimple({}, { messages }, options);
		await new Promise((resolve) => setImmediate(resolve));
	};
	return { tap, models, call, sent, events, watched, restored: () => provider.streamSimple === original };
}

it("watches the expected request once, and no other", async () => {
	const { tap, models, call, watched } = setup();
	const mine = message();
	tap.expect(models, [mine], "a");
	await call([message()]);
	await call([mine]);
	await call([mine]);
	assert.deepEqual(watched, ["a"]);
});

it("keeps what others changed in the request, and changes it on top", async () => {
	const seen: unknown[] = [];
	const { tap, models, call, sent } = setup({
		payload: (payload) => {
			seen.push(payload);
			return seen.length === 1 ? undefined : { from: "us" };
		},
	});
	for (const _ of [1, 2]) {
		const mine = message();
		tap.expect(models, [mine], "a");
		await call([mine], { onPayload: () => ({ from: "other" }) });
	}
	assert.deepEqual(seen, [{ from: "other" }, { from: "other" }]);
	assert.deepEqual(sent, [{ from: "other" }, { from: "us" }]);
});

it("never breaks a request, and puts the provider back", async () => {
	const fail = () => {
		throw new Error("ours");
	};
	const { tap, models, call, sent, events, restored } = setup({ payload: fail, raw: fail, event: fail });
	const mine = message();
	tap.expect(models, [mine], "a");
	await call([mine]);
	assert.deepEqual(sent, [{ from: "pi" }]);
	assert.deepEqual(events, [{ type: "done" }]);
	tap.close();
	assert.ok(restored());
});
