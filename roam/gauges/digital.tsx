import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";
import styles from "../speedometer.module.css";
import { useSteadyTps } from "../steady.ts";
import { type GaugeView, speedText } from "../view.ts";
import { angleAt, arc, CENTER, point, shares } from "./scale.ts";

const SEGMENTS = 40;
const GAP = 0.25;
const MARK_RADIUS = 128;
const SEGMENT_PLACES = Array.from({ length: SEGMENTS }, (_, place) => place);

const STROKES: Readonly<Record<string, string>> = {
	0: "abcdef",
	1: "bc",
	2: "abged",
	3: "abgcd",
	4: "fgbc",
	5: "afgcd",
	6: "afgedc",
	7: "abc",
	8: "abcdefg",
	9: "abcdfg",
	"–": "g",
};
const DIGIT = { width: 32, height: 60, step: 43 } as const;
const PATHS = {
	a: "M 4 0 H 28 L 23 6 H 9 Z",
	b: "M 32 3 V 28 L 26 24 V 9 Z",
	c: "M 32 32 V 57 L 26 51 V 36 Z",
	d: "M 4 60 H 28 L 23 54 H 9 Z",
	e: "M 0 32 V 57 L 6 51 V 36 Z",
	f: "M 0 3 V 28 L 6 24 V 9 Z",
	g: "M 4 30 L 8 27 H 24 L 28 30 L 24 33 H 8 Z",
} as const;
const STROKE_NAMES = Object.keys(PATHS) as (keyof typeof PATHS)[];

export function Digital({ view }: { readonly view: GaugeView }) {
	const { t } = useMessages(messages);
	const { tps, max, phase, estimated, tokens } = view;
	const digits = useSteadyTps(view);
	const lit = Math.round(Math.min(1, (tps ?? 0) / max) * SEGMENTS);
	return (
		<svg aria-hidden="true" className={styles.dial} viewBox="0 0 300 262">
			<rect className={styles.digitalPanel} height="260" rx="18" width="298" x="1" y="1" />
			{SEGMENT_PLACES.map((place) => (
				<path
					className={styles.digitalSegment}
					d={arc(118, (place + GAP / 2) / SEGMENTS, (place + 1 - GAP / 2) / SEGMENTS)}
					data-on={place < lit ? "" : undefined}
					key={place}
				/>
			))}
			{shares(6).map((at) => {
				const [x, y] = point(angleAt(at), 95);
				return (
					<text className={styles.digitalNumber} dominantBaseline="central" key={at} x={x} y={y}>
						{(max * at).toLocaleString("en-US")}
					</text>
				);
			})}
			<Marks view={view} />
			<Digits reading={speedText(digits, estimated)} />
			<text className={styles.digitalUnit} x={CENTER} y="196">
				{t("unit")}
			</text>
			<text className={styles.digitalUnit} x={CENTER} y="216">
				{tokens === 0 ? "" : t("tokensSoFar", tokens.toLocaleString("en-US"))}
			</text>
			<Lamp label={t("lampThinking")} on={phase === "thinking"} x={100} />
			<Lamp label={t("lampStalled")} on={phase === "stalled"} warn x={150} />
			<Lamp label={t("lampEstimate")} on={tps !== null && estimated} x={200} />
		</svg>
	);
}

function Marks({ view: { average, best, max } }: { readonly view: GaugeView }) {
	const { t } = useMessages(messages);
	const mark = (tps: number | null, label: string, className: string | undefined) =>
		tps === null ? null : (
			<g transform={`rotate(${angleAt(tps / max)} ${CENTER} ${CENTER})`}>
				<title>{label}</title>
				<path className={className} d={`M ${CENTER} ${CENTER - MARK_RADIUS} l -5 -9 h 10 Z`} />
			</g>
		);
	return (
		<>
			{mark(average, t("average"), styles.digitalAverage)}
			{mark(best, t("best"), styles.digitalBest)}
		</>
	);
}

function Digits({ reading }: { readonly reading: string }) {
	const { width, height, step } = DIGIT;
	const digits = [...reading.replace(/[~,.]/g, "")];
	const decimal = reading.includes(".");
	const cells = [...Array<string>(Math.max(0, 3 - digits.length)).fill(""), ...digits];
	const scale = Math.min(1, 3.5 / cells.length);
	const left = -((cells.length - 1) * step + width) / 2;
	return (
		<g data-speed-reading={reading} transform={`translate(${CENTER} 146) scale(${scale}) skewX(-6)`}>
			{cells.map((digit, i) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: a digit is its place.
				<g key={i} transform={`translate(${left + i * step} ${-height / 2})`}>
					{STROKE_NAMES.map((name) => (
						<path
							className={styles.digitalStroke}
							d={PATHS[name]}
							data-on={STROKES[digit]?.includes(name) ? "" : undefined}
							key={name}
						/>
					))}
				</g>
			))}
			{decimal ? (
				<circle
					className={styles.digitalStroke}
					cx={left + (cells.length - 1) * step - 5.5}
					cy={height / 2 - 3}
					data-on=""
					r="3.5"
				/>
			) : null}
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
		<g className={styles.digitalLamp} data-on={on ? "" : undefined} data-warn={warn ? "" : undefined}>
			<rect height="18" rx="3" width="44" x={x - 22} y="230" />
			<text dominantBaseline="central" x={x} y="239.5">
				{label}
			</text>
		</g>
	);
}
