// On each session's worker: watches the model requests of its conversations and serves their speeds to the page.
import { readFileSync, writeFileSync } from "node:fs";
// machine-paths: this worker's own data folder, on the server's machine (never a machine's path).
import { join } from "node:path";
import {
	arr,
	bool,
	checkValue,
	contribute,
	defineFacet,
	num,
	obj,
	type Schema,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	defineExtension,
	GenerationTask,
	hook,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { Calibrations } from "../src/live.ts";
import { loadExtras } from "../src/settings.ts";
import { ConversationSpeed, EMPTY, LAPS_MAX, Lap, type Reading } from "./contract.ts";
import { ConversationMeter } from "./meter.ts";
import { speedPlugin } from "./plugin.ts";
import { Tap } from "./tap.ts";

type Readings = Readonly<Record<string, Reading>>;

/** Every conversation's reading, from the meters to the page. */
const AllReadings = speedPlugin.registry<Readings, Readings>("readings", { version: 1 });

const PerClass = <T extends Schema>(of: T) => obj({ prose: of, cjk: of, tool: of });
/**
 * Finished responses and what they taught the live estimate, kept in the session's own folder so they survive its
 * worker, which stops when idle.
 */
const Saved = obj({
	conversations: arr(obj({ conversation: ConversationKey, laps: arr(Lap, { max: LAPS_MAX }) })),
	calibrations: arr(
		obj({
			model: str(),
			factor: PerClass(num()),
			learned: PerClass(bool()),
			thinkingIsSummary: bool(),
			alwaysSummarizes: bool(),
		}),
	),
});
type Saved = Static<typeof Saved>;
const NOTHING: Saved = { conversations: [], calibrations: [] };
const SAVED_FILE = "cpepper96.speedometer.json";

function readSaved(dir: string): Saved {
	try {
		const value: unknown = JSON.parse(readFileSync(join(dir, SAVED_FILE), "utf8"));
		return checkValue(Saved, value) === undefined ? (value as Saved) : NOTHING;
	} catch {
		return NOTHING;
	}
}

export default defineFacet((host) => {
	host.serve(AllReadings, { compose: (table) => table[0]?.value ?? {} });
	host.serve(
		ConversationSpeed,
		({ conversation }, _principal, _admitted, self) => {
			const all = self.registry(AllReadings);
			return { reading: () => self.derive([all], ([readings]) => readings[conversation] ?? EMPTY) };
		},
		{ admit: admitBySessionAccess(ConversationSpeed) },
	);

	contribute(host, speedPlugin.id("meters"), (self) => {
		const { dir } = self.registry(WorkerRuntime).value;
		const saved = readSaved(dir);
		const readings = self.writable<Readings>(
			Object.fromEntries(saved.conversations.map(({ conversation, laps }) => [conversation, { ...EMPTY, laps }])),
		);
		self.contribute(AllReadings, readings);

		const calibrations = new Calibrations(
			saved.calibrations.map(({ model, ...calibration }) => [model, calibration]),
		);
		const meters = new Map<ConversationKey, ConversationMeter>();
		let names: (id: string) => string | undefined = () => undefined;
		let extrasRefused = false;
		let closed = false;

		const save = () => {
			const state = {
				conversations: Object.entries(readings.value).map(([conversation, { laps }]) => ({ conversation, laps })),
				calibrations: calibrations.entries().map(([model, calibration]) => ({ model, ...calibration })),
			};
			try {
				writeFileSync(join(dir, SAVED_FILE), JSON.stringify(state));
			} catch {
				// The history is a convenience; the live reading goes on without it.
			}
		};
		const meterOf = (key: ConversationKey) => {
			let meter = meters.get(key);
			if (meter === undefined) {
				meter = new ConversationMeter(
					{
						calibrations,
						providerName: (id) => names(id) ?? id,
						extras: () => !extrasRefused && loadExtras(),
						refuseExtras: () => {
							extrasRefused = true;
						},
						publish: (reading) => {
							if (closed) return;
							const before = readings.value[key];
							readings.set({ ...readings.value, [key]: reading });
							if (before?.laps !== reading.laps) save();
						},
					},
					readings.value[key]?.laps,
				);
				meters.set(key, meter);
			}
			return meter;
		};

		const tap = new Tap<ConversationKey>((key, model) => meterOf(key).watch(model));
		self.open(
			async () => undefined,
			() => {
				closed = true;
				tap.close();
				for (const meter of meters.values()) meter.stop();
			},
		);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: speedPlugin.id("watch"),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: ({ messages }, api) => {
							const { models } = api;
							names = (id) => models.getProvider(id)?.name;
							tap.expect(models, messages, conversationKey(api.conversationId));
							return undefined;
						},
					}),
				],
			}),
		]);
	});
});
