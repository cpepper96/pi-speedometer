// An equalizer whose bars are the last seconds of the response: one bar per quarter second, newest at the right.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { SAMPLES_MAX } from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "../speedometer.module.css";
import { type GaugeView, speedText } from "../view.ts";

const SEGMENTS = 14;

/** A bar's height in whole segments; any speed lights one. */
const lit = (sample: number | null, max: number) =>
	sample === null || sample <= 0 ? 0 : Math.max(1, Math.round(Math.min(1, sample / max) * SEGMENTS));

export function Bars({ view }: { readonly view: GaugeView }) {
	const { t } = useMessages(messages);
	const { samples, max, average, phase, tps, estimated } = view;
	const padded = [...Array<null>(Math.max(0, SAMPLES_MAX - samples.length)).fill(null), ...samples];
	return (
		<div className={styles.bars}>
			<div className={styles.barsReading}>
				<strong data-speed-reading="">{speedText(tps, estimated)}</strong> {t("unit")}
			</div>
			<div className={styles.barsPlot} data-phase={phase}>
				{padded.map((sample, place) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a bar is its place.
					<span className={styles.bar} key={place}>
						<span style={{ transform: `scaleY(${lit(sample, max) / SEGMENTS})` }} />
					</span>
				))}
				{average === null ? null : (
					<span className={styles.barsAverage} style={{ insetBlockEnd: `${(average / max) * 100}%` }}>
						<span>
							{t("average")} {speedText(average, false)}
						</span>
					</span>
				)}
			</div>
		</div>
	);
}
