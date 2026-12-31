import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { ConversationSpeed } from "./contract.ts";
import { SpeedPane } from "./contract.web.ts";
import { Mini } from "./gauges/mini.tsx";
import { messages } from "./messages.ts";
import styles from "./speedometer.module.css";
import { useSteadyTps } from "./steady.ts";
import { durationText, methodOf, speedText, viewOf } from "./view.ts";

const READING = ["reading"] as const;

export function SpeedChip({ where: { session, conversation } }: ComposerButtonProps) {
	if (session === undefined || conversation === undefined) return null;
	return <Chip conversation={conversation} session={session} />;
}

function Chip({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const hold = useHeld(ConversationSpeed, { session, conversation }, READING);
	const view = hold.kind === "ready" ? viewOf(hold.held.data.reading) : undefined;
	const digits = useSteadyTps(view ?? { phase: "done", tps: null });
	if (view === undefined) return null;
	const text =
		view.phase === "stalled"
			? t("stalled", durationText(view.phaseMs))
			: digits !== null
				? `${speedText(digits, view.estimated)} ${t("unit")}`
				: view.phase === "thinking"
					? t("thinking", durationText(view.phaseMs))
					: view.phase === "done"
						? t(view.lap === undefined ? "methodShort" : methodOf(view.lap))
						: t(view.phase);
	return (
		<button
			className={styles.chip}
			data-speed-chip={view.phase}
			disabled={side === undefined}
			onClick={() => side?.open(SpeedPane)}
			type="button"
		>
			<Mini view={view} />
			{text}
		</button>
	);
}
