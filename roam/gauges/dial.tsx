// A car's speedometer: a needle over a round scale, a digital reading, and warning lamps.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";
import styles from "../speedometer.module.css";
import { type GaugeView, speedText } from "../view.ts";

const CENTER = 150;
const START = -120;
const SWEEP = 240;
const MAJORS = 10;
const MINORS = 5;

const angleOf = (tps: number, max: number) => START + SWEEP * Math.min(1, Math.max(0, tps / max));

function point(angle: number, radius: number): readonly [number, number] {
	const rad = ((angle - 90) * Math.PI) / 180;
	return [CENTER + radius * Math.cos(rad), CENTER + radius * Math.sin(rad)];
}

function arc(radius: number): string {
	const [x1, y1] = point(START, radius);
	const [x2, y2] = point(START + SWEEP, radius);
	return `M ${x1} ${y1} A ${radius} ${radius} 0 1 1 ${x2} ${y2}`;
}

const TRACK = arc(128);

export function Dial({ view }: { readonly view: GaugeView }) {
	const { t } = useMessages(messages);
	const { tps, max, best, average, phase, estimated } = view;
	return (
		<svg aria-hidden="true" className={styles.dial} viewBox="0 0 300 262">
			<circle className={styles.dialRim} cx={CENTER} cy={CENTER} r="146" />
			<circle className={styles.dialFace} cx={CENTER} cy={CENTER} r="140" />
			<path className={styles.dialTrack} d={TRACK} pathLength="1" />
			<path
				className={styles.dialLit}
				d={TRACK}
				pathLength="1"
				style={{ strokeDashoffset: 1 - Math.min(1, (tps ?? 0) / max) }}
			/>
			{Array.from({ length: MAJORS * MINORS + 1 }, (_, i) => {
				const major = i % MINORS === 0;
				const angle = START + (SWEEP * i) / (MAJORS * MINORS);
				const [x1, y1] = point(angle, 120);
				const [x2, y2] = point(angle, major ? 106 : 113);
				return (
					<line
						className={major ? styles.dialMajor : styles.dialMinor}
						key={angle}
						x1={x1}
						x2={x2}
						y1={y1}
						y2={y2}
					/>
				);
			})}
			{Array.from({ length: MAJORS / 2 + 1 }, (_, i) => {
				const value = (max * i * 2) / MAJORS;
				const [x, y] = point(angleOf(value, max), 88);
				return (
					<text className={styles.dialNumber} dominantBaseline="central" key={value} x={x} y={y}>
						{value.toLocaleString("en-US")}
					</text>
				);
			})}
			{average === null ? null : <Mark angle={angleOf(average, max)} label={t("average")} />}
			{best === null ? null : <Mark angle={angleOf(best, max)} best label={t("best")} />}
			<g className={styles.needle} style={{ transform: `rotate(${angleOf(tps ?? 0, max)}deg)` }}>
				<path
					d={`M ${CENTER - 4} ${CENTER + 20} L ${CENTER - 1.2} 46 L ${CENTER + 1.2} 46 L ${CENTER + 4} ${CENTER + 20} Z`}
				/>
			</g>
			<circle className={styles.dialHub} cx={CENTER} cy={CENTER} r="13" />
			<text className={styles.dialReading} data-speed-reading="" x={CENTER} y="213">
				{speedText(tps, estimated)}
			</text>
			<text className={styles.dialUnit} x={CENTER} y="231">
				{t("unit")}
			</text>
			<Lamp label={t("lampThinking")} on={phase === "thinking"} x={104} />
			<Lamp label={t("lampStalled")} on={phase === "stalled"} warn x={150} />
			<Lamp label={t("lampEstimate")} on={tps !== null && estimated} x={196} />
		</svg>
	);
}

/** A mark on the rim: how fast this model was before. */
function Mark({
	angle,
	label,
	best = false,
}: {
	readonly angle: number;
	readonly label: string;
	readonly best?: boolean;
}) {
	return (
		<g transform={`rotate(${angle} ${CENTER} ${CENTER})`}>
			<title>{label}</title>
			<path className={best ? styles.dialBest : styles.dialAverage} d={`M ${CENTER} 19 l -5 -9 h 10 Z`} />
		</g>
	);
}

function Lamp({
	x,
	label,
	on,
	warn = false,
}: {
	readonly x: number;
	readonly label: string;
	readonly on: boolean;
	readonly warn?: boolean;
}) {
	return (
		<text className={styles.lamp} data-on={on ? "" : undefined} data-warn={warn ? "" : undefined} x={x} y="252">
			{label}
		</text>
	);
}
