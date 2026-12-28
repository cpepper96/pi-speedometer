/** Character counts for a piece of streamed text. The text itself is never kept. */
export interface TextSize {
	latin: number;
	cjk: number;
}

const isCjk = (cp: number) =>
	(cp >= 0x3040 && cp <= 0x30ff) || // kana
	(cp >= 0x3400 && cp <= 0x9fff) || // CJK ideographs
	(cp >= 0xac00 && cp <= 0xd7af) || // hangul
	(cp >= 0xf900 && cp <= 0xfaff); // CJK compatibility

export function measureText(text: string): TextSize {
	let cjk = 0;
	let total = 0;
	for (const ch of text) {
		total++;
		if (isCjk(ch.codePointAt(0)!)) cjk++;
	}
	return { latin: total - cjk, cjk };
}

/**
 * Size of a streamed field. Recordings replace every string with
 * `{ $latin, $cjk }`, so this accepts both and recordings can be replayed.
 */
export function sizeOf(value: unknown): TextSize | undefined {
	if (typeof value === "string") return value ? measureText(value) : undefined;
	if (value && typeof value === "object" && "$latin" in value) {
		const v = value as { $latin: number; $cjk?: number };
		return v.$latin || v.$cjk ? { latin: v.$latin, cjk: v.$cjk ?? 0 } : undefined;
	}
	return undefined;
}

/** Text classes that tokenize differently enough to need their own ratio. */
export type TokenClass = "prose" | "cjk" | "tool";

const CHARS_PER_TOKEN: Record<TokenClass, number> = { prose: 4, cjk: 1.5, tool: 3.3 };

/** Rough token estimate per class, before any per-model correction. */
export function estimateByClass(size: TextSize, isTool: boolean): Partial<Record<TokenClass, number>> {
	const latinClass: TokenClass = isTool ? "tool" : "prose";
	return {
		[latinClass]: size.latin / CHARS_PER_TOKEN[latinClass],
		cjk: size.cjk / CHARS_PER_TOKEN.cjk,
	};
}

export function estimateTokens(size: TextSize, isTool: boolean): number {
	return Object.values(estimateByClass(size, isTool)).reduce((a, b) => a + b, 0);
}
