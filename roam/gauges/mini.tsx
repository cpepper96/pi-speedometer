// The gauge small enough for the line under the composer.
import styles from "../speedometer.module.css";
import type { GaugeView } from "../view.ts";

export function Mini({ view: { tps, max } }: { readonly view: GaugeView }) {
	const share = Math.min(1, (tps ?? 0) / max);
	return (
		<svg aria-hidden="true" className={styles.mini} viewBox="0 0 26 16">
			<path className={styles.miniLine} d="M 3 14 A 10 10 0 0 1 23 14" />
			<path className={styles.miniNeedle} d="M 13 14 V 5" style={{ transform: `rotate(${-90 + 180 * share}deg)` }} />
		</svg>
	);
}
