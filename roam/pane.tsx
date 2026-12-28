// The pane beside a conversation: the gauge, its style, and the figures behind it.
import { Button, SegmentedControl, Text } from "@earendil-works/elanor-react";
import { ErrorLine, NotAvailable, useAction, useHeld, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { STYLES, type StyleName, useStyle } from "./choices.ts";
import { ConversationSpeed, ExtrasSwitch, type Lap, type Reading } from "./contract.ts";
import { Digital } from "./gauges/digital.tsx";
import { Sport } from "./gauges/sport.tsx";
import { Vintage } from "./gauges/vintage.tsx";
import { messages } from "./messages.ts";
import styles from "./speedometer.module.css";
import { durationText, type GaugeView, lapTps, speedText, viewOf } from "./view.ts";

const READING = ["reading"] as const;
const ON = ["on"] as const;
const RECENT = 10;
const DRAWN = { sport: Sport, vintage: Vintage, digital: Digital } as const satisfies Record<StyleName, unknown>;
const METHODS = {
	server: "methodServer",
	streamed: "methodStreamed",
	boundary: "methodBoundary",
	estimated: "methodEstimated",
} as const;

export function SpeedPaneView({ session, conversation }: SidePartProps<undefined>) {
	const hold = useHeld(ConversationSpeed, { session, conversation }, READING);
	switch (hold.kind) {
		case "loading":
			return null;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			return <Shown reading={hold.held.data.reading} />;
	}
}

function Shown({ reading }: { readonly reading: Reading }) {
	const { t } = useMessages(messages);
	const [style, setStyle] = useStyle();
	const view = viewOf(reading);
	const Drawn = DRAWN[style];
	return (
		<div className={styles.pane} data-speed-pane={style}>
			<SegmentedControl.Root<StyleName>
				aria-label={t("style")}
				density="compact"
				onValueChange={([next]) => {
					if (next !== undefined) setStyle(next);
				}}
				value={[style]}
			>
				{STYLES.map((each) => (
					<SegmentedControl.Item data-speed-style={each} key={each} value={each}>
						{t(each)}
					</SegmentedControl.Item>
				))}
			</SegmentedControl.Root>
			{view === undefined ? (
				<Text className={styles.note}>{t("nothing")}</Text>
			) : (
				<>
					<div
						aria-label={view.tps === null ? t("speedUnknown") : t("speedIs", speedText(view.tps, false))}
						className={styles.stage}
						role="img"
					>
						<Drawn view={view} />
					</div>
					<Caption view={view} />
				</>
			)}
			{reading.extrasRefused ? <ErrorLine text={t("refused")} /> : null}
			{reading.laps.length === 0 ? null : <Laps laps={reading.laps} />}
			<Extras />
		</div>
	);
}

/** Whose speed it is, what is going on or how it was measured, and the times. */
function Caption({ view }: { readonly view: GaugeView }) {
	const { t } = useMessages(messages);
	const { lap, phase, phaseMs } = view;
	const state =
		phase === "done"
			? t(lap?.speed ? METHODS[lap.speed.method] : "methodNone")
			: phase === "thinking" || phase === "stalled"
				? t(phase, durationText(phaseMs))
				: t(phase);
	return (
		<div className={styles.caption}>
			<strong>{view.model}</strong>
			<span>
				{view.provider}
				{lap?.host ? ` · ${lap.host}` : ""}
			</span>
			<span data-speed-state={phase}>{state}</span>
			{lap === undefined ? null : (
				<dl className={styles.figures}>
					{lap.firstOutputMs === null || (lap.ttftMs ?? 0) - lap.firstOutputMs <= 50 ? null : (
						<Figure
							name={t("firstOutput")}
							value={`${lap.firstOutputEstimated ? "~" : ""}${durationText(lap.firstOutputMs)}`}
						/>
					)}
					{lap.ttftMs === null ? null : <Figure name={t("ttft")} value={durationText(lap.ttftMs)} />}
					<Figure
						more={lap.reasoning ? t("ofThem", lap.reasoning.toLocaleString("en-US")) : undefined}
						name={t("tokens")}
						value={lap.output.toLocaleString("en-US")}
					/>
				</dl>
			)}
		</div>
	);
}

function Figure({
	name,
	value,
	more,
}: {
	readonly name: string;
	readonly value: string;
	readonly more?: string | undefined;
}) {
	return (
		<div>
			<dt>{name}</dt>
			<dd>
				{value}
				{more === undefined ? null : <small> {more}</small>}
			</dd>
		</div>
	);
}

function Laps({ laps }: { readonly laps: readonly Lap[] }) {
	const { t } = useMessages(messages);
	return (
		<section>
			<h3 className={styles.heading}>{t("recent")}</h3>
			<table className={styles.laps}>
				<thead>
					<tr>
						<th scope="col">{t("model")}</th>
						<th scope="col">{t("how")}</th>
						<th scope="col">{t("unit")}</th>
					</tr>
				</thead>
				<tbody>
					{laps
						.slice(-RECENT)
						.reverse()
						.map((lap) => (
							<tr data-speed-lap={lap.speed?.method ?? "none"} key={lap.id}>
								<td>{lap.model}</td>
								<td>{t(lap.speed ? METHODS[lap.speed.method] : "methodNone")}</td>
								<td>{speedText(lapTps(lap), lap.speed?.method === "estimated")}</td>
							</tr>
						))}
				</tbody>
			</table>
			<Text className={styles.note}>{t("estimateMark")}</Text>
		</section>
	);
}

/** The owner's switch for the small request changes that get better data. */
function Extras() {
	const { t } = useMessages(messages);
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const hold = useHeld(ExtrasSwitch, owner ? {} : undefined, ON);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	if (held === undefined) return null;
	const { on } = held.data;
	return (
		<div className={styles.extras}>
			<Text className={styles.note}>{t(on ? "extrasOn" : "extrasOff")}</Text>
			<Button
				data-speed-extras={on ? "on" : "off"}
				hierarchy="tertiary"
				onClick={() => action.run((ctx) => held.plain.set({ on: !on }, ctx))}
				pending={action.pending}
			>
				{t(on ? "turnOff" : "turnOn")}
			</Button>
			<ErrorLine text={action.error} />
		</div>
	);
}
