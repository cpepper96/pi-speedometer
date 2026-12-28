// A race against ghosts: this response drives beside this model's average and its best, each at its real speed.
// Your car stays in the middle and the ghosts pull ahead or fall behind. Hidden thinking is a tunnel.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { CSSProperties } from "react";
import { messages } from "../messages.ts";
import styles from "../speedometer.module.css";
import { type GaugeView, leadOf, speedText } from "../view.ts";

/** The gap that puts a ghost at the edge, at the least: smaller gaps should look small. */
const MIN_GAP = 60;
/** Percent of the road between the middle and the edge a car may reach. */
const REACH = 36;
const PX_PER_TOKEN = 3;

export function Race({ view }: { readonly view: GaugeView }) {
	const { t } = useMessages(messages);
	const { best, average, tps, estimated, phase, tokens, id } = view;
	const ghosts = [
		...(best === null ? [] : [{ name: t("best"), tps: best, lead: leadOf(best, view) }]),
		...(average === null ? [] : [{ name: t("average"), tps: average, lead: leadOf(average, view) }]),
	];
	const widest = Math.max(MIN_GAP, ...ghosts.map(({ lead }) => Math.abs(lead)));
	const tunnel = phase === "thinking" && tps === null;
	return (
		<div className={styles.race}>
			<div className={styles.road} data-tunnel={tunnel ? "" : undefined} key={id}>
				{ghosts.map(({ name, tps: speed, lead }) => (
					<Lane
						distance={tokens}
						ghost
						key={name}
						name={name}
						note={
							tokens === 0
								? ""
								: Math.abs(lead) < 1
									? t("level")
									: lead > 0
										? t("ahead", Math.round(lead).toLocaleString("en-US"))
										: t("behind", Math.round(-lead).toLocaleString("en-US"))
						}
						offset={(lead / widest) * REACH}
						speed={speedText(speed, false)}
					/>
				))}
				<Lane
					distance={tokens}
					name={t("thisResponse")}
					note={tunnel ? t("tunnel") : ""}
					offset={0}
					speed={speedText(tps, estimated)}
				/>
			</div>
			{ghosts.length === 0 ? <p className={styles.note}>{t("raceFirst")}</p> : null}
		</div>
	);
}

function Lane({
	name,
	speed,
	note,
	offset,
	distance,
	ghost = false,
}: {
	readonly name: string;
	readonly speed: string;
	readonly note: string;
	/** From the middle of the road, in percent of its width. */
	readonly offset: number;
	readonly distance: number;
	readonly ghost?: boolean;
}) {
	return (
		<div className={styles.lane} data-ghost={ghost ? "" : undefined}>
			<div className={styles.laneText}>
				<span>{name}</span>
				<span>{note}</span>
				<strong data-speed-reading={ghost ? undefined : ""}>{speed}</strong>
			</div>
			<div className={styles.asphalt} style={{ "--speed-road": `${-distance * PX_PER_TOKEN}px` } as CSSProperties}>
				<span className={styles.carPlace} style={{ transform: `translateX(${offset}%)` }}>
					<Car />
				</span>
			</div>
		</div>
	);
}

function Car() {
	return (
		<svg aria-hidden="true" className={styles.car} viewBox="0 0 64 30">
			<path className={styles.beam} d="M 60 7 L 118 -8 V 38 L 60 23 Z" />
			<rect className={styles.wheel} height="4" rx="1.5" width="11" x="9" y="0.5" />
			<rect className={styles.wheel} height="4" rx="1.5" width="11" x="43" y="0.5" />
			<rect className={styles.wheel} height="4" rx="1.5" width="11" x="9" y="25.5" />
			<rect className={styles.wheel} height="4" rx="1.5" width="11" x="43" y="25.5" />
			<path className={styles.body} d="M 6 4 H 46 Q 61 5 62 15 Q 61 25 46 26 H 6 Q 2 26 2 22 V 8 Q 2 4 6 4 Z" />
			<path
				className={styles.glass}
				d="M 38 7 Q 45 15 38 23 L 31 21 Q 34 15 31 9 Z M 13 9 L 19 10.5 V 19.5 L 13 21 Z"
			/>
		</svg>
	);
}
