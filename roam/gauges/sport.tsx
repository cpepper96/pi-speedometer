// Sport: a black face, a lit arc and a red needle, like a modern car's.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";
import styles from "../speedometer.module.css";
import { type GaugeView, speedText } from "../view.ts";
import { angleAt, arc, CENTER, Marks, point, shares, tick } from "./scale.tsx";

const TRACK = arc(128);

export function Sport({ view }: { readonly view: GaugeView }) {
	const { t } = useMessages(messages);
	const { tps, max, phase, estimated } = view;
	const share = (tps ?? 0) / max;
	const reading = speedText(tps, estimated);
	return (
		<svg aria-hidden="true" className={styles.dial} viewBox="0 0 300 262">
			<circle className={styles.dialRim} cx={CENTER} cy={CENTER} r="146" />
			<circle className={styles.dialFace} cx={CENTER} cy={CENTER} r="140" />
			<path className={styles.dialTrack} d={TRACK} pathLength="1" />
			<path
				className={styles.dialLit}
				d={TRACK}
				pathLength="1"
				style={{ strokeDashoffset: 1 - Math.min(1, share) }}
			/>
			{shares(51).map((at, i) => (
				<line
					className={i % 5 === 0 ? styles.dialMajor : styles.dialMinor}
					key={at}
					{...tick(at, 120, i % 5 === 0 ? 106 : 113)}
				/>
			))}
			{shares(6).map((at) => {
				const [x, y] = point(angleAt(at), 88);
				return (
					<text className={styles.dialNumber} dominantBaseline="central" key={at} x={x} y={y}>
						{(max * at).toLocaleString("en-US")}
					</text>
				);
			})}
			<Marks averageClass={styles.dialAverage} bestClass={styles.dialBest} radius={131} view={view} />
			<g className={styles.needle} style={{ transform: `rotate(${angleAt(share)}deg)` }}>
				<path
					d={`M ${CENTER - 4} ${CENTER + 20} L ${CENTER - 1.2} 46 L ${CENTER + 1.2} 46 L ${CENTER + 4} ${CENTER + 20} Z`}
				/>
			</g>
			<circle className={styles.dialHub} cx={CENTER} cy={CENTER} r="13" />
			<text className={styles.dialReading} data-speed-reading={reading} x={CENTER} y="213">
				{reading}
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
