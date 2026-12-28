// What the three styles share: a round scale from the lower left over the top to the lower right, and marks on it.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";
import type { GaugeView } from "../view.ts";

export const CENTER = 150;
const START = -120;
const SWEEP = 240;

/** Where `share` of the scale is, in degrees from the top. */
export const angleAt = (share: number) => START + SWEEP * Math.min(1, Math.max(0, share));

export function point(angle: number, radius: number): readonly [number, number] {
	const rad = ((angle - 90) * Math.PI) / 180;
	return [CENTER + radius * Math.cos(rad), CENTER + radius * Math.sin(rad)];
}

/** The scale's line at `radius`, from the share `from` to the share `to`. */
export function arc(radius: number, from = 0, to = 1): string {
	const [x1, y1] = point(angleAt(from), radius);
	const [x2, y2] = point(angleAt(to), radius);
	return `M ${x1} ${y1} A ${radius} ${radius} 0 ${(to - from) * SWEEP > 180 ? 1 : 0} 1 ${x2} ${y2}`;
}

/** A line across the scale at `share`, between two radii. */
export function tick(share: number, outer: number, inner: number) {
	const [x1, y1] = point(angleAt(share), outer);
	const [x2, y2] = point(angleAt(share), inner);
	return { x1, y1, x2, y2 };
}

/** `count` shares from 0 to 1. */
export const shares = (count: number): readonly number[] => Array.from({ length: count }, (_, i) => i / (count - 1));

/** This model's average and best on the rim: a small arrow at `radius` that points inward. */
export function Marks({
	view: { average, best, max },
	radius,
	averageClass,
	bestClass,
}: {
	readonly view: GaugeView;
	readonly radius: number;
	readonly averageClass: string | undefined;
	readonly bestClass: string | undefined;
}) {
	const { t } = useMessages(messages);
	const mark = (tps: number | null, label: string, className: string | undefined) =>
		tps === null ? null : (
			<g transform={`rotate(${angleAt(tps / max)} ${CENTER} ${CENTER})`}>
				<title>{label}</title>
				<path className={className} d={`M ${CENTER} ${CENTER - radius} l -5 -9 h 10 Z`} />
			</g>
		);
	return (
		<>
			{mark(average, t("average"), averageClass)}
			{mark(best, t("best"), bestClass)}
		</>
	);
}
