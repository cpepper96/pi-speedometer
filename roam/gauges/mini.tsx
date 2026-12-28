// The chosen gauge, small enough for the line under the composer.
import type { GaugeName } from "../choices.ts";
import styles from "../speedometer.module.css";
import { type GaugeView, leadOf } from "../view.ts";

const BARS = 9;

export function Mini({ gauge, view }: { readonly gauge: GaugeName; readonly view: GaugeView }) {
	const { tps, max, samples, average } = view;
	const share = Math.min(1, (tps ?? 0) / max);
	if (gauge === "bars") {
		const recent = [...Array<null>(BARS).fill(null), ...samples].slice(-BARS);
		return (
			<svg aria-hidden="true" className={styles.mini} viewBox="0 0 26 16">
				{recent.map((sample, place) => {
					const height = Math.max(1.5, Math.min(1, (sample ?? 0) / max) * 15);
					// biome-ignore lint/suspicious/noArrayIndexKey: a bar is its place.
					return <rect height={height} key={place} width="2" x={place * 3} y={15.5 - height} />;
				})}
			</svg>
		);
	}
	if (gauge === "race") {
		const lead = average === null ? 0 : leadOf(average, view);
		const ghost = 13 + (lead / Math.max(60, Math.abs(lead))) * 9;
		return (
			<svg aria-hidden="true" className={styles.mini} viewBox="0 0 26 16">
				{average === null ? null : (
					<rect className={styles.miniGhost} height="4" rx="1.5" width="7" x={ghost - 3.5} y="2" />
				)}
				<rect height="4" rx="1.5" width="7" x="9.5" y="10" />
				<path className={styles.miniLine} d="M 0 8 H 26" strokeDasharray="4 3" />
			</svg>
		);
	}
	return (
		<svg aria-hidden="true" className={styles.mini} viewBox="0 0 26 16">
			<path className={styles.miniLine} d="M 3 14 A 10 10 0 0 1 23 14" />
			<path className={styles.miniNeedle} d="M 13 14 V 5" style={{ transform: `rotate(${-90 + 180 * share}deg)` }} />
		</svg>
	);
}
