export const CENTER = 150;
const START = -120;
const SWEEP = 240;

export const angleAt = (share: number) => START + SWEEP * Math.min(1, Math.max(0, share));

export function point(angle: number, radius: number): readonly [number, number] {
	const rad = ((angle - 90) * Math.PI) / 180;
	return [CENTER + radius * Math.cos(rad), CENTER + radius * Math.sin(rad)];
}

export function arc(radius: number, from = 0, to = 1): string {
	const [x1, y1] = point(angleAt(from), radius);
	const [x2, y2] = point(angleAt(to), radius);
	return `M ${x1} ${y1} A ${radius} ${radius} 0 ${(to - from) * SWEEP > 180 ? 1 : 0} 1 ${x2} ${y2}`;
}

export const shares = (count: number): readonly number[] => Array.from({ length: count }, (_, i) => i / (count - 1));
