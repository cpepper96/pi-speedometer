// Lets the plugin see each response as the provider streams it.
//
// Pi Roam has no hook for this yet: its hooks see a request before it goes out and the finished answer, and the
// partial answer it publishes is throttled. So this wraps `streamSimple` on the session's model providers, which
// already takes the callbacks needed (`onPayload`, `onResponse`, `onProviderStreamEvent`), and passes everything else
// through untouched. (Not on its `Models`: each read of a hook's `models` is a new object around the providers.)
import type { AssistantMessageEvent, Message, Models } from "@earendil-works/pi-roam/v1/worker";

type Provider = ReturnType<Models["getProviders"]>[number];
type StreamSimple = Provider["streamSimple"];
type SentModel = Parameters<StreamSimple>[0];

/** Told what happens to one request. */
export interface Watcher {
	/** The request is about to go out. Answers the payload to send instead, or `undefined` to leave it alone. */
	payload(payload: unknown, model: SentModel): unknown;
	/** The provider answered, or refused, an attempt. */
	response(status: number): void;
	/** An event as the provider sent it. */
	raw(data: unknown, model: SentModel): void;
	/** The same response in Pi's own events, ending in `done` or `error`. */
	event(event: AssistantMessageEvent): void;
}

/** Observing must never break a request. */
function quietly<T>(work: () => T): T | undefined {
	try {
		return work();
	} catch {
		return undefined;
	}
}

export class Tap<Key> {
	/** The last message of each request about to be made, which its stream call is recognized by. */
	readonly #expected = new WeakMap<object, Key>();
	readonly #watch: (key: Key, model: SentModel) => Watcher;
	#undo: (() => void)[] = [];
	#wrapped = new WeakSet<Provider>();

	constructor(watch: (key: Key, model: SentModel) => Watcher) {
		this.#watch = watch;
	}

	/** Watches the next request of `messages` made through `models`. */
	expect(models: Models, messages: readonly Message[], key: Key): void {
		const last = messages.at(-1);
		if (last === undefined) return;
		for (const provider of models.getProviders()) this.#wrap(provider);
		this.#expected.set(last, key);
	}

	/** Puts every provider back as it was. */
	close(): void {
		for (const undo of this.#undo) undo();
		this.#undo = [];
		this.#wrapped = new WeakSet();
	}

	#wrap(provider: Provider): void {
		if (this.#wrapped.has(provider)) return;
		this.#wrapped.add(provider);
		const original = provider.streamSimple;
		const wrapper: StreamSimple = (model, context, options) => {
			// Compactions and other plugins' requests come through here too, and are not expected.
			const last = context.messages.at(-1);
			const key = last === undefined ? undefined : this.#expected.get(last);
			if (last === undefined || key === undefined) return original.call(provider, model, context, options);
			this.#expected.delete(last);
			const watcher = quietly(() => this.#watch(key, model));
			if (watcher === undefined) return original.call(provider, model, context, options);

			const stream = original.call(provider, model, context, {
				...options,
				onPayload: async (payload, sent) => {
					const replaced = await options?.onPayload?.(payload, sent);
					return quietly(() => watcher.payload(replaced ?? payload, sent)) ?? replaced;
				},
				onResponse: (response, sent) => {
					quietly(() => watcher.response(response.status));
					return options?.onResponse?.(response, sent);
				},
				onProviderStreamEvent: (data, sent) => {
					quietly(() => watcher.raw(data, sent));
					return options?.onProviderStreamEvent?.(data, sent);
				},
			});
			const push = stream.push.bind(stream);
			stream.push = (event) => {
				quietly(() => watcher.event(event));
				push(event);
			};
			return stream;
		};
		provider.streamSimple = wrapper;
		this.#undo.push(() => {
			// Someone may have wrapped it again since; then this one stays, watching nothing.
			if (provider.streamSimple === wrapper) provider.streamSimple = original;
		});
	}
}
