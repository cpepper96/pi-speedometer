// The three styles as a page draws them, live and done, on a desktop and a phone. A browser test: it runs only with
// `CHROMIUM_BIN`. With `SPEED_SHOTS` naming a folder it also leaves the README's screenshots there.
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	type Browser,
	owner as machineOwner,
	openPage,
	PHONE,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { STYLES, type StyleName } from "../choices.ts";
import { fakeProvider } from "./provider.ts";
import { addModels, newSession, pickModel, piOf, reading, repositoryCopy, say } from "./world.ts";

const SHOTS = process.env.SPEED_SHOTS;
const DESKTOP: Viewport = { width: 1300, height: 900, phone: false };

it(
	"draws each style, live and done",
	{ skip: process.env.CHROMIUM_BIN === undefined && "no CHROMIUM_BIN" },
	async () => {
		const copy = await repositoryCopy();
		const fake = await fakeProvider();
		const page = await openPage(
			{ plugins: [copy], as: (server, ctx) => machineOwner(server, ctx), viewport: DESKTOP },
			context,
		);
		const b = page.browser;
		const pick = async (name: StyleName) => {
			await b.click(`[data-speed-style="${name}"]`);
			await b.wait(`document.querySelector("[data-speed-pane=${name}]") !== null`);
		};
		try {
			const world = { t: page.server, owner: page.as, pi: await piOf(page.server) };
			const models = await addModels(world, fake.url);
			await pickModel(world, models.thinker);
			const session = await newSession(world, "Speed test");
			const rates = [140, 95, 180];
			fake.answer(...rates.map((rate) => ({ rate, hidden: 60, visible: 120 })), {
				rate: 160,
				hidden: 1000,
				visible: 4000,
			});
			for (const [n] of rates.entries()) {
				await say(world, session, `Question ${n + 1}`);
				await reading(world, session, ({ laps }) => laps.length === n + 1, `answer ${n + 1}`);
			}

			await size(b, DESKTOP);
			await page.open(`/at/w/${session}?app=pi.coding.app`);
			await b.wait(`document.querySelector("[data-speed-chip=done]") !== null`);
			await b.click("[data-speed-chip]");
			await b.wait(`document.querySelectorAll("[data-speed-lap]").length === 3`);
			for (const name of STYLES) {
				await pick(name);
				await b.settled("[data-speed-pane]");
				await b.wait(
					`Math.abs(Number(document.querySelector("[data-speed-reading]").dataset.speedReading) / 180 - 1) < 0.1`,
				);
				await shot(b, `${name}-done`);
			}

			await say(world, session, "A hard one");
			await b.wait(`document.querySelector("[data-speed-state=thinking]") !== null`);
			await new Promise((resolve) => setTimeout(resolve, 3000));
			await shot(b, "digital-thinking");
			for (const name of ["vintage", "sport"] as const) {
				await pick(name);
				await shot(b, `${name}-thinking`);
			}
			await b.wait(`document.querySelector("[data-speed-state=output]") !== null`);
			await new Promise((resolve) => setTimeout(resolve, 1500));
			for (const name of STYLES) {
				await pick(name);
				await new Promise((resolve) => setTimeout(resolve, 700));
				await shot(b, `${name}-live`);
			}
			await dark(b, true);
			await size(b, PHONE);
			await new Promise((resolve) => setTimeout(resolve, 700));
			assert.ok(await fits(b), "the pane is wider than the phone");
			for (const name of STYLES) {
				await pick(name);
				await new Promise((resolve) => setTimeout(resolve, 700));
				await shot(b, `${name}-phone-dark`);
			}
		} catch (error) {
			await shot(b, "failure");
			throw error;
		} finally {
			await page.close(context);
			await fake.close();
			await rm(copy, { recursive: true, force: true });
		}
	},
);

async function fits(b: Browser): Promise<boolean> {
	const { x, width } = await b.box("[data-speed-pane]");
	return x >= 0 && x + width <= PHONE.width;
}

/** Sizes the page as `viewport` at twice its pixels, so the pictures stay sharp. */
async function size(b: Browser, viewport: Viewport): Promise<void> {
	await b.size(viewport);
	await b.call("Emulation.setDeviceMetricsOverride", {
		width: viewport.width,
		height: viewport.height,
		deviceScaleFactor: 2,
		mobile: viewport.phone,
	});
}

async function dark(b: Browser, on: boolean): Promise<void> {
	await b.call("Emulation.setEmulatedMedia", {
		features: [{ name: "prefers-color-scheme", value: on ? "dark" : "light" }],
	});
}

/** Saves the page as `<name>.png` in `SPEED_SHOTS`, if set. */
async function shot(b: Browser, name: string): Promise<void> {
	if (SHOTS === undefined) return;
	const { data } = (await b.call("Page.captureScreenshot", { format: "png" })) as { readonly data: string };
	await writeFile(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}
