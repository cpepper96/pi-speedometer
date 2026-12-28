// Vintage: a cream face in a chrome ring, serif numbers, jewel lamps, and an odometer that rolls with the tokens.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useId } from "react";
import { messages } from "../messages.ts";
import styles from "../speedometer.module.css";
import { type GaugeView, speedText } from "../view.ts";
import { angleAt, arc, CENTER, Marks, point, shares, tick } from "./scale.tsx";

const WHEELS = 6;
const WHEEL = { width: 15, height: 20, top: 219 } as const;
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export function Vintage({ view }: { readonly view: GaugeView }) {
	const { t } = useMessages(messages);
	const chrome = useId();
	const { tps, max, phase, estimated, tokens } = view;
	const reading = speedText(tps, estimated);
	return (
		<svg aria-hidden="true" className={styles.dial} viewBox="0 0 300 300">
			<defs>
				<linearGradient id={chrome} x1="0" x2="0.35" y1="0" y2="1">
					<stop offset="0" stopColor="#fbfbfa" />
					<stop offset="0.35" stopColor="#9b9d9e" />
					<stop offset="0.5" stopColor="#e9eaea" />
					<stop offset="0.75" stopColor="#77797b" />
					<stop offset="1" stopColor="#c9cbcc" />
				</linearGradient>
			</defs>
			<circle className={styles.vintageEdge} cx={CENTER} cy={CENTER} fill={`url(#${chrome})`} r="147" />
			<circle className={styles.vintageFace} cx={CENTER} cy={CENTER} r="134" />
			<path className={styles.vintageRail} d={arc(121)} />
			<path className={styles.vintageRail} d={arc(113)} />
			{shares(51).map((at, i) => (
				<line
					className={i % 5 === 0 ? styles.vintageMajor : styles.vintageMinor}
					key={at}
					{...tick(at, 121, i % 5 === 0 ? 106 : 113)}
				/>
			))}
			{shares(6).map((at) => {
				const [x, y] = point(angleAt(at), 86);
				return (
					<text className={styles.vintageNumber} dominantBaseline="central" key={at} x={x} y={y}>
						{(max * at).toLocaleString("en-US")}
					</text>
				);
			})}
			<Marks averageClass={styles.vintageAverage} bestClass={styles.vintageBest} radius={122} view={view} />
			<Jewel label={t("lampThinking")} on={phase === "thinking"} x={118} />
			<Jewel label={t("lampStalled")} on={phase === "stalled"} warn x={150} />
			<Jewel label={t("lampEstimate")} on={tps !== null && estimated} x={182} />
			<text className={styles.vintageReading} data-speed-reading={reading} x={CENTER} y="196">
				{reading}
			</text>
			<text className={styles.vintageUnit} x={CENTER} y="211">
				{t("unit")}
			</text>
			<Odometer tokens={tokens} />
			<text className={styles.vintageUnit} x={CENTER} y="253">
				{t("odometer")}
			</text>
			<g className={styles.vintageNeedle} style={{ transform: `rotate(${angleAt((tps ?? 0) / max)}deg)` }}>
				<path
					d={`M ${CENTER - 3.5} ${CENTER + 26} L ${CENTER - 1} 40 L ${CENTER + 1} 40 L ${CENTER + 3.5} ${CENTER + 26} Z`}
				/>
				<circle cx={CENTER} cy={CENTER + 26} r="6" />
			</g>
			<circle className={styles.vintageEdge} cx={CENTER} cy={CENTER} fill={`url(#${chrome})`} r="10" />
		</svg>
	);
}

/** The response's tokens on number wheels, each rolling to its digit. */
function Odometer({ tokens }: { readonly tokens: number }) {
	const clip = useId();
	const { width, height, top } = WHEEL;
	const left = CENTER - (WHEELS * width) / 2;
	return (
		<>
			<clipPath id={clip}>
				<rect height={height} width={WHEELS * width} x={left} y={top} />
			</clipPath>
			<rect
				className={styles.odometerCase}
				height={height + 4}
				rx="2"
				width={WHEELS * width + 4}
				x={left - 2}
				y={top - 2}
			/>
			<g clipPath={`url(#${clip})`}>
				{Array.from({ length: WHEELS }, (_, wheel) => {
					const place = WHEELS - 1 - wheel;
					const digit = Math.floor(tokens / 10 ** place) % 10;
					return (
						<g key={place}>
							<rect
								className={styles.odometerWheel}
								height={height}
								width={width - 1}
								x={left + wheel * width + 0.5}
								y={top}
							/>
							<g className={styles.odometerDigits} style={{ transform: `translateY(${-digit * height}px)` }}>
								{DIGITS.map((each) => (
									<text
										dominantBaseline="central"
										key={each}
										x={left + (wheel + 0.5) * width}
										y={top + (each + 0.5) * height + 0.5}
									>
										{each}
									</text>
								))}
							</g>
						</g>
					);
				})}
			</g>
		</>
	);
}

function Jewel({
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
		<g className={styles.jewel} data-on={on ? "" : undefined} data-warn={warn ? "" : undefined}>
			<circle cx={x} cy="103" r="4.5" />
			<text x={x} y="118">
				{label}
			</text>
		</g>
	);
}
