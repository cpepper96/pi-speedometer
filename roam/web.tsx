// On the page: the speedometer beside a conversation, and one line of it under the composer.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BoltIcon, type Command, command, useCommand } from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	SessionParts,
	type SideCommandsProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { SpeedChip } from "./chip.tsx";
import { SpeedPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { SpeedPaneView } from "./pane.tsx";
import { speedPlugin } from "./plugin.ts";

const ShowSpeed: Command = { id: speedPlugin.id("show"), title: messages.message("commandShow"), icon: BoltIcon };

function PaneCommands({ open }: SideCommandsProps<undefined>) {
	useCommand(ShowSpeed, () => open());
	return null;
}

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: SpeedPane,
			title: messages.message("title"),
			icon: BoltIcon,
			component: SpeedPaneView,
			commands: PaneCommands,
		}),
	]);
	composerPart(self, { slot: "below", part: speedPlugin.id("chip"), component: SpeedChip });
	command(self, ShowSpeed);
	self.contribute(Translations, messages.translations);
});
