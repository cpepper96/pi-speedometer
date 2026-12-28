// What the end-to-end tests share: the plugin as Pi Roam installs it, a fake provider's models, and sessions that ask
// them something.
import { cp, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { CredentialSignIn, flowOf } from "@earendil-works/pi-roam/v1/auth";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { CompatibleKind } from "@earendil-works/pi-roam/v1/providers";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import { ids, type PagePerson, type TestServer, within } from "@earendil-works/pi-roam/v1/testing";
import { ConversationSpeed, type Reading } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/**
 * The repository without its `node_modules`: Pi Roam's built-in plugins lie in there, and a test server refuses a
 * plugin folder around them.
 */
export async function repositoryCopy(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "speedometer-"));
	for (const name of ["package.json", "src", "roam"])
		await cp(join(ROOT, name), join(root, name), { recursive: true });
	return root;
}

export type World = { readonly t: TestServer; readonly owner: PagePerson; readonly pi: WorkspaceId };

export const piOf = (t: TestServer): Promise<WorkspaceId> =>
	t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);

async function as<T>({ t, owner }: World, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(owner, context)).root(fn, context);
}

/** Waits for the Pi's vault, where keys go: a fresh server makes it just after its start. */
async function vaultReady({ t }: World): Promise<void> {
	await until(
		(await t.host.get(OneThing, { kind: FileVaultKind.name }, context)).thing,
		(id) => id !== "",
		within("the Pi's vault", context),
	);
}

/** A key as a person types it; the fake provider takes any. */
async function typeKey(ctx: Ctx<PiRoamPrincipal>) {
	const signIn = await ctx.get(CredentialSignIn, {});
	await signIn.start({ flow: flowOf(CompatibleKind), method: "api_key" }, ctx);
	const asked = await until(
		signIn.attempt,
		(now) => now?.status === "working" && now.prompt !== null,
		within("the key's question", ctx),
	);
	if (asked?.status !== "working" || asked.prompt === null) throw new Error("no question for the key");
	await signIn.answer({ prompt: asked.prompt.prompt, value: "test" }, ctx);
	await until(signIn.attempt, (now) => now?.status === "done", within("the key", ctx));
	return asked.attempt;
}

/** The model of a provider of the Pi, and how hard it thinks. */
export type TestModel = Awaited<ReturnType<typeof addModel>>;

/** Makes the fake provider at `url` a model provider of the Pi that speaks `api`, with one model. */
async function addModel(
	world: World,
	url: string,
	{
		api,
		id,
		name,
		thinking,
	}: {
		api: "openai-completions" | "anthropic-messages";
		id: string;
		name: string;
		thinking: "off" | "high";
	},
) {
	const { t, owner, pi } = world;
	const attempt = await as(world, typeKey);
	const provider = await t.host.root(async (ctx) => {
		const { thing } = await makeThing(
			await ctx.get(Things, {}),
			CompatibleKind,
			{
				workspace: pi,
				name: `${name}'s provider`,
				input: { connection: { api, baseUrl: url }, attempt },
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		return thing;
	}, context);
	const model = ids.model(id);
	await as(world, async (ctx) => {
		const ref = withTicks(await ctx.get(CompatibleKind.contract, { workspace: pi, thing: provider }), "configure")!;
		await ref.setModel({ model, definition: { id, name, reasoning: thinking !== "off" } }, ctx);
	});
	return { provider, model, thinking };
}

/** The fake provider's models: one writes its words as it goes, the other first thinks out of sight. */
export async function addModels(world: World, url: string) {
	await vaultReady(world);
	return {
		plain: await addModel(world, url, { api: "openai-completions", id: "swift-1", name: "Swift 1", thinking: "off" }),
		thinker: await addModel(world, url, {
			api: "anthropic-messages",
			id: "claude-ponder-1",
			name: "Ponder 1",
			thinking: "high",
		}),
	};
}

/** New sessions start on `model`. */
export async function pickModel(world: World, model: TestModel): Promise<void> {
	const { t, pi } = world;
	const defaults = await until(
		(await t.host.get(OneThing, { kind: SessionDefaultsKind.name }, context)).thing,
		(id) => id !== "",
		within("Pi's session defaults", context),
	);
	await as(world, async (ctx) => {
		const ref = await ctx.get(SessionDefaultsKind.contract, {
			workspace: pi,
			thing: ids.thing(defaults, SessionDefaultsKind),
		});
		await withTicks(ref, "edit")!.setFields({ model }, ctx);
	});
}

export function newSession({ t, owner, pi }: World, name: string): Promise<SessionId> {
	return t.host.root(async (ctx) => {
		const { workspace } = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			{ workspace: pi, name, input: {}, by: { kind: "person", person: owner.person } },
			ctx,
		);
		return sessionOf(workspace);
	}, context);
}

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<ConversationKey> {
	const workspace = session as unknown as WorkspaceId;
	const things = await ctx.get(ThingsList, { workspace, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace, thing: idOf(AgentKind, row!)! });
	return (await until(agent.main, (key) => key !== null, within("the agent's main", ctx)))!;
}

/** Says `text` in `session`. */
export function say(world: World, session: SessionId, text: string): Promise<void> {
	return as(world, async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: await mainOf(session, ctx) });
		await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
	});
}

/** The speed of `session`'s main conversation as a page gets it, once `test` holds of it. */
export function reading(
	world: World,
	session: SessionId,
	test: (reading: Reading) => boolean,
	what: string,
): Promise<Reading> {
	return as(world, async (ctx) => {
		const ref = await ctx.get(ConversationSpeed, { session, conversation: await mainOf(session, ctx) });
		return until(withTicks(ref, "read")!.reading, test, within(what, ctx));
	});
}
