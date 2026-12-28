// The line under a session's composer: the chosen gauge, small, and the speed. A press opens the pane.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useGauge } from "./choices.ts";
import { ConversationSpeed } from "./contract.ts";
import { SpeedPane } from "./contract.web.ts";
import { Mini } from "./gauges/mini.tsx";
import { messages } from "./messages.ts";
import styles from "./speedometer.module.css";
import { durationText, speedText, viewOf } from "./view.ts";

const READING = ["reading"] as const;

export function SpeedChip({ where: { session, conversation } }: ComposerButtonProps) {
	if (session === undefined || conversation === undefined) return null;
	return <Chip conversation={conversation} session={session} />;
}

function Chip({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const [gauge] = useGauge();
	const hold = useHeld(ConversationSpeed, { session, conversation }, READING);
	const view = hold.kind === "ready" ? viewOf(hold.held.data.reading) : undefined;
	if (view === undefined) return null;
	const text =
		view.tps !== null
			? `${speedText(view.tps, view.estimated)} ${t("unit")}`
			: view.phase === "thinking"
				? t("thinking", durationText(view.phaseMs))
				: view.phase === "stalled"
					? t("stalled", durationText(view.phaseMs))
					: view.phase === "done"
						? t("methodNone")
						: t(view.phase);
	return (
		<button
			className={styles.chip}
			data-speed-chip={view.phase}
			disabled={side === undefined}
			onClick={() => side?.open(SpeedPane)}
			type="button"
		>
			<Mini gauge={gauge} view={view} />
			{text}
		</button>
	);
}
