// On the server: the owner's switch, kept in the same file the pi extension's `/speed extras` writes.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { loadExtras, saveExtras } from "../src/settings.ts";
import { ExtrasSwitch } from "./contract.ts";

export default defineFacet((host) => {
	host.serve(
		ExtrasSwitch,
		(_params, _principal, _admitted, self) => {
			const on = self.writable(loadExtras());
			return {
				on: self.derive([on], ([value]) => value),
				set: async (args) => {
					saveExtras(args.on);
					on.set(args.on);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);
});
