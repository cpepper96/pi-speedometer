#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startProvider } from "./provider.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../..");
const PI = process.env.PI_BIN ?? join(REPO, "node_modules/.bin/pi");
const EVIDENCE = process.env.VERIFY_EVIDENCE ?? join(tmpdir(), "verify-pi-speedometer");

const PROVIDERS = {
	plain: { api: "openai-completions", path: "/v1", models: ["visible", "hidden"] },
	openai: { api: "openai-responses", path: "/v1", models: ["openai-reasoner"] },
	fireworks: { api: "openai-completions", baseUrl: "https://api.fireworks.ai/inference/v1", models: ["fireworks"] },
	openrouter: { api: "openai-completions", baseUrl: "https://openrouter.ai/api/v1", models: ["routed", "routed-reasoner"] },
	anthropic: { api: "anthropic-messages", baseUrl: "https://api.anthropic.com", models: ["claude-counts", "claude-rejects"] },
};
const REASONERS = new Set(["hidden", "routed-reasoner", "openai-reasoner", "claude-counts", "claude-rejects"]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function writeModels(agentDir, providerUrl) {
	const providers = Object.fromEntries(
		Object.entries(PROVIDERS).map(([name, { api, path, baseUrl, models }]) => [
			`verify-${name}`,
			{
				api,
				baseUrl: baseUrl ?? providerUrl + path,
				apiKey: "verify-key",
				models: models.map((id) => ({
					id,
					reasoning: REASONERS.has(id),
					input: ["text"],
					contextWindow: 100_000,
					maxTokens: 8000,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				})),
			},
		]),
	);
	writeFileSync(join(agentDir, "models.json"), JSON.stringify({ providers }));
}

class Pi {
	constructor(name, model, provider) {
		this.name = name;
		this.frames = [];
		this.home = mkdtempSync(join(tmpdir(), "verify-pi-"));
		this.socket = join(this.home, "tmux");
		const agentDir = join(this.home, "agent");
		mkdirSync(agentDir);
		writeModels(agentDir, provider.url);
		const env = {
			HOME: this.home,
			PI_CODING_AGENT_DIR: agentDir,
			PI_OFFLINE: "1",
			VERIFY_PROVIDER_URL: provider.url,
			NODE_OPTIONS: `--import ${join(HERE, "redirect.mjs")}`,
			NO_PROXY: "127.0.0.1",
			no_proxy: "127.0.0.1",
		};
		const args = ["--no-session", "--no-extensions", "-e", join(REPO, "extensions/pi-speedometer.ts"), "--model", model];
		if (REASONERS.has(model)) args.push("--thinking", "medium");
		this.tmux(
			"new-session", "-d", "-x", "160", "-y", "50", "-c", this.home,
			...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
			process.execPath, PI, ...args,
		);
	}

	tmux(...args) {
		return execFileSync("tmux", ["-S", this.socket, ...args], { encoding: "utf8" });
	}

	screen() {
		const screen = this.tmux("capture-pane", "-p");
		if (this.frames.at(-1) !== screen) this.frames.push(screen);
		return screen;
	}

	async waitFor(pattern, timeoutMs = 20_000) {
		const deadline = Date.now() + timeoutMs;
		while (Date.now() < deadline) {
			const found = this.screen().match(pattern);
			if (found) return found;
			await sleep(100);
		}
		throw new Error(`never showed ${pattern}`);
	}

	async type(text) {
		this.tmux("send-keys", "-l", text);
		await sleep(200);
		this.tmux("send-keys", "Enter");
	}

	files(pattern) {
		const dir = join(this.home, ".pi");
		if (!existsSync(dir)) return [];
		return readdirSync(dir, { recursive: true }).filter((file) => pattern.test(file)).map((file) => join(dir, file));
	}

	close() {
		mkdirSync(EVIDENCE, { recursive: true });
		const evidence = join(EVIDENCE, `${this.name}.txt`);
		writeFileSync(evidence, this.frames.join(`\n${"=".repeat(160)}\n`));
		try {
			this.tmux("kill-server");
		} catch {}
		rmSync(this.home, { recursive: true, force: true });
		return evidence;
	}
}

function near(what, shown, expected) {
	if (Math.abs(Number(shown) / expected - 1) > 0.05) throw new Error(`${what}: showed ${shown}, true value ${expected}`);
}

function expect(ok, what) {
	if (!ok) throw new Error(what);
}

const FINAL = /(~?)([\d.]+) tok\/s +ttft .*total/;

const SCENARIOS = {
	"visible-text": {
		model: "visible",
		async drive(pi) {
			await pi.type("hi");
			const [, mark, final] = await pi.waitFor(FINAL);
			near("final speed", final, 100);
			expect(mark === "", "a fully visible reply is measured, not estimated");
			await pi.type("again");
			await pi.waitFor(/Working/);
			await sleep(2000);
			const [, live] = await pi.waitFor(/~([\d.]+) tok\/s/);
			near("live speed, once the model's token size is known", live, 100);
			return `final ${final}, then live ~${live}, true 100`;
		},
	},
	"hidden-count-only": {
		model: "hidden",
		async drive(pi) {
			await pi.type("hi");
			const [, mark, final] = await pi.waitFor(FINAL);
			near("final speed", final, 100);
			expect(mark === "~", "a guess must be marked ~");
			return `final ~${final}, true 100`;
		},
	},
	"hidden-with-start-signal": {
		model: "openai-reasoner",
		async drive(pi) {
			await pi.type("hi");
			await pi.waitFor(/thinking \ds/);
			const [, mark, final] = await pi.waitFor(FINAL);
			near("final speed", final, 100);
			expect(mark === "", "a start signal allows a measurement");
			return `final ${final}, true 100`;
		},
	},
	"anthropic-live-thinking": {
		model: "claude-counts",
		async drive(pi, provider) {
			await pi.type("hi");
			const [, live] = await pi.waitFor(/thinking [3-5]s +~\d+ tok +~([\d.]+) tok\/s/);
			const [, , final] = await pi.waitFor(FINAL);
			near("live thinking speed", live, 100);
			near("final speed", final, 100);
			const { betas } = provider.requests[0];
			expect(betas.includes("thinking-token-count"), "the beta header was not sent");
			return `live ~${live} while thinking, final ${final}, true 100`;
		},
	},
	"anthropic-rejects-setting": {
		model: "claude-rejects",
		async drive(pi, provider) {
			await pi.type("hi");
			await pi.waitFor(/now off for this session/);
			await pi.type("again");
			const [, , final] = await pi.waitFor(FINAL);
			near("final speed", final, 100);
			const retried = provider.requests.at(-1).betas;
			expect(!retried.includes("thinking-token-count"), "the rejected header was sent again");
			return `warned, then the next message worked at ${final}`;
		},
	},
	"fireworks-server-timing": {
		model: "fireworks",
		async drive(pi) {
			await pi.type("hi");
			const [, , final] = await pi.waitFor(FINAL);
			near("final speed", final, 125);
			return `final ${final}, server says 125, client saw 100`;
		},
	},
	"openrouter-lookup": {
		model: "routed",
		async drive(pi, provider) {
			await pi.type("hi");
			await pi.waitFor(FINAL);
			await sleep(1500);
			await pi.type("/speed");
			const [, shown] = await pi.waitFor(/([\d.]+) tok\/s .*@ HostX; server-reported/);
			near("looked-up speed", shown, 125);
			const lookup = provider.requests.find(({ url }) => url.includes("/generation"));
			expect(lookup.authorization === "Bearer verify-key", "the lookup did not use the provider's key");
			return `final ${shown} from OpenRouter's record, host HostX`;
		},
	},
	"openrouter-hidden-reasoning": {
		model: "routed-reasoner",
		async drive(pi) {
			await pi.type("hi");
			await pi.waitFor(FINAL);
			await sleep(1500);
			await pi.type("/speed");
			const [, shown] = await pi.waitFor(/~([\d.]+) tok\/s .*@ HostX; estimated/);
			near("speed", shown, 100);
			return `kept its own ~${shown}, not the record's`;
		},
	},
	commands: {
		model: "visible",
		async drive(pi, provider) {
			await pi.type("/speed record");
			await pi.waitFor(/Recording stream timings/);
			await pi.type("my secret plan");
			await pi.waitFor(FINAL);
			await pi.type("/speed csv");
			await pi.waitFor(/Wrote 1 turns/);
			const [csv] = pi.files(/\.csv$/);
			const [header, row] = readFileSync(csv, "utf8").split("\n").map((line) => line.split(","));
			near("CSV speed", row[header.indexOf("tokPerSec")], 100);
			const [recording] = pi.files(/\.jsonl$/);
			const recorded = readFileSync(recording, "utf8");
			expect(recorded.includes('"kind":"raw"'), "nothing was recorded");
			expect(!/word|secret/.test(recorded), "the recording contains message text");
			await pi.type("/speed extras off");
			await pi.waitFor(/Speed extras are off/);
			const [settings] = pi.files(/pi-speedometer\.json$/);
			expect(JSON.parse(readFileSync(settings, "utf8")).extras === false, "the choice was not saved");
			expect(provider.requests.length === 1, "a command reached the provider");
			return "report, CSV, recording without text, and the saved setting";
		},
	},
};

function doctor() {
	const version = (command, ...args) => execFileSync(command, args, { encoding: "utf8" }).trim();
	console.log(`repo ${REPO}\nnode ${process.version}\ntmux ${version("tmux", "-V")}\npi   ${version(process.execPath, PI, "--version")}`);
}

async function verify(name) {
	const { model, drive } = SCENARIOS[name];
	const provider = await startProvider();
	const pi = new Pi(name, model, provider);
	let failure;
	let summary;
	try {
		await pi.waitFor(new RegExp(`${model}`));
		await sleep(1000);
		summary = await drive(pi, provider);
	} catch (error) {
		failure = error;
	}
	const evidence = pi.close();
	provider.close();
	console.log(`${failure ? "FAIL" : "PASS"} ${name}: ${failure?.message ?? summary}\n     ${evidence}`);
	return !failure;
}

const args = process.argv.slice(2);
if (args[0] === "doctor") doctor();
else {
	const unknown = args.filter((name) => !(name in SCENARIOS));
	if (unknown.length) {
		console.error(`Unknown: ${unknown.join(", ")}. Use doctor, or any of:\n  ${Object.keys(SCENARIOS).join("\n  ")}`);
		process.exit(2);
	}
	const names = args.length ? args : Object.keys(SCENARIOS);
	const results = [];
	for (let i = 0; i < names.length; i += 4) results.push(...(await Promise.all(names.slice(i, i + 4).map(verify))));
	process.exitCode = results.every(Boolean) ? 0 : 1;
}
