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

export const TICK_MS = 250;
export const LAPS_MAX = 50;

const orNull = <T extends Parameters<typeof union>[0][number]>(type: T) => union([type, nul()]);

export const Live = obj({
	phase: oneOf("waiting", "thinking", "output", "stalled"),
	provider: str(),
	model: str(),
	tps: orNull(num()),
	phaseMs: num(),
	tokens: num(),
	peak: num(),
});
export type Live = Static<typeof Live>;

export const Lap = obj({
	id: int(),
	provider: str(),
	model: str(),
	host: str(),
	speed: orNull(obj({ method: oneOf("server", "streamed", "boundary", "estimated"), tokens: num(), ms: num() })),
	output: num(),
	reasoning: orNull(num()),
	ttftMs: orNull(num()),
	firstOutputMs: orNull(num()),
	firstOutputEstimated: bool(),
	peak: num(),
});
export type Lap = Static<typeof Lap>;

export const Reading = obj({
	live: orNull(Live),
	laps: arr(Lap, { max: LAPS_MAX }),
	extrasRefused: bool(),
});
export type Reading = Static<typeof Reading>;

export const EMPTY: Reading = { live: null, laps: [], extrasRefused: false };

export const ConversationSpeed = speedPlugin.remote("conversation-speed", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { reading: Reading },
	ticks: { read: { gives: ["reading"] } },
});

export const ExtrasSwitch = speedPlugin.remote("extras-switch", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { on: bool() },
	methods: { set: method(obj({ on: bool() })) },
});
