// What the worker measures and the page shows, plus the owner's switch for changing requests.
import {
	arr,
	bool,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { speedPlugin } from "./plugin.ts";

/** How often a response in progress is published, and how much time one sample covers. */
export const TICK_MS = 250;
export const SAMPLES_MAX = 32;
export const LAPS_MAX = 50;

const orNull = <T extends Parameters<typeof union>[0][number]>(type: T) => union([type, nul()]);

/** The response in progress. Its speeds are always estimates. */
export const Live = obj({
	phase: oneOf("waiting", "thinking", "output", "stalled"),
	provider: str(),
	model: str(),
	/** `null`: not known, such as during hidden thinking without token counts. */
	tps: orNull(num()),
	/** How long the phase has lasted, for `thinking` and `stalled`. */
	phaseMs: num(),
	/** Visible output so far and the time it took, thinking left out. */
	tokens: num(),
	ms: num(),
	/** One speed per tick, oldest first; `null` where none was known. */
	samples: arr(orNull(num()), { max: SAMPLES_MAX }),
});
export type Live = Static<typeof Live>;

/** A finished response. */
export const Lap = obj({
	/** Counts up within the conversation. */
	id: int(),
	provider: str(),
	model: str(),
	/** The host behind a router such as OpenRouter, `""` when unknown. */
	host: str(),
	/** `null`: too short to time. */
	speed: orNull(obj({ method: oneOf("server", "streamed", "boundary", "estimated"), tokens: num(), ms: num() })),
	output: num(),
	/** `null`: the provider did not say. */
	reasoning: orNull(num()),
	ttftMs: orNull(num()),
	firstOutputMs: orNull(num()),
	firstOutputEstimated: bool(),
	samples: arr(orNull(num()), { max: SAMPLES_MAX }),
});
export type Lap = Static<typeof Lap>;

export const Reading = obj({
	live: orNull(Live),
	/** Oldest first. */
	laps: arr(Lap, { max: LAPS_MAX }),
	/** A provider refused a request because of a setting this plugin added, which is off since. */
	extrasRefused: bool(),
});
export type Reading = Static<typeof Reading>;

export const EMPTY: Reading = { live: null, laps: [], extrasRefused: false };

/** One conversation's speed, live, for whoever may read the session. */
export const ConversationSpeed = speedPlugin.remote("conversation-speed", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { reading: Reading },
	ticks: { read: { gives: ["reading"] } },
});

/** Whether requests may be changed to get better timing data. For the Pi's owners. */
export const ExtrasSwitch = speedPlugin.remote("extras-switch", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { on: bool() },
	methods: { set: method(obj({ on: bool() })) },
});
