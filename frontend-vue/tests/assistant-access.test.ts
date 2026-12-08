/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, readonly, ref } from "vue";
import { createChatTransport } from "../app/runtime/chat-transport";
import { followAssistantAccess } from "../app/runtime/assistant-access";
import type { AssistantAccess } from "../app/chat/utils/access";
import {
	CONVERSATION_ID,
	createHarness,
	deliver,
	openPanel,
	unmountPanel,
} from "./support/panel-harness";

const MEMBER: AssistantAccess = {
	read: "data",
	act: false,
	subscription: "member",
	provider: "claude",
	linked: true,
	configured: true,
	production: true,
	isOwner: false,
	myAgentsPath: "/me/agents",
};

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	localStorage.clear();
});

async function headerLine(access: AssistantAccess) {
	const harness = createHarness();
	harness.access.value = access;
	const panel = await openPanel(harness);
	return { panel, harness, line: panel.find(".cb__access") };
}

describe("the access line under the chat header", () => {
	it("shows read, actions and the member's own subscription, and links to My AI agents in production (fails a line that shows nothing, or one that stays plain text in production)", async () => {
		const { line, harness } = await headerLine(MEMBER);
		expect(line.text()).toBe(
			"Read: data · Actions: off · Subscription: Claude (yours)",
		);
		const link = line.find("a");
		expect(link.attributes("href")).toBe("/me/agents");
		await link.trigger("click");
		expect(harness.navigate).toHaveBeenCalledWith("/me/agents");
	});

	it("words read false, structure and data, and actions on and off, each its own way (fails a mapping that collapses two states)", async () => {
		const off = await headerLine({ ...MEMBER, read: false, act: true });
		expect(off.line.text()).toContain("Read: off · Actions: on");
		unmountPanel();
		const structure = await headerLine({ ...MEMBER, read: "structure" });
		expect(structure.line.text()).toContain("Read: structure · Actions: off");
	});

	it("names the subscription by who pays it: server and this machine, with the provider (fails a line that always says yours)", async () => {
		const server = await headerLine({
			...MEMBER,
			subscription: "server",
			provider: "codex",
		});
		expect(server.line.text()).toContain("Subscription: Codex (server)");
		unmountPanel();
		const machine = await headerLine({
			...MEMBER,
			production: false,
			subscription: "machine",
		});
		expect(machine.line.text()).toContain("Claude (this machine)");
	});

	it("says not linked for a member with no subscription, whatever provider the access names (fails a line that shows a provider nobody linked)", async () => {
		const { line } = await headerLine({ ...MEMBER, linked: false });
		expect(line.text()).toContain("Subscription: not linked");
		expect(line.text()).not.toContain("Claude");
	});

	it("is plain text in development, without a link (fails a line linking to a production-only page)", async () => {
		const { line } = await headerLine({
			...MEMBER,
			production: false,
			subscription: "machine",
		});
		expect(line.find("a").exists()).toBe(false);
		expect(line.text()).toContain("Read: data");
	});

	it("names an ACP agent from the sidecar's providers list, never from the dashboard (fails a line that prints the raw agent id)", async () => {
		const harness = createHarness();
		harness.access.value = {
			...MEMBER,
			subscription: "server",
			provider: "zeta",
		};
		const panel = await openPanel(harness);
		deliver(harness, {
			type: "settings_update",
			settings: { provider: "claude" },
			builderAvailable: true,
			providers: {
				claude: { available: true },
				zeta: { available: true, label: "Zeta Agent", tier: "acp" },
			},
		});
		await nextTick();
		expect(panel.find(".cb__access").text()).toContain("Zeta Agent (server)");
	});

	it("is absent until the DMS answers (fails a header that invents an access)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		expect(panel.find(".cb__access").exists()).toBe(false);
	});
});

describe("the empty chat when the access blocks the assistant", () => {
	async function blocked(access: AssistantAccess) {
		const harness = createHarness();
		harness.access.value = access;
		const panel = await openPanel(harness);
		return { panel, harness, empty: panel.find(".cb-empty") };
	}

	it("tells the owner the assistant is not configured, offers no suggestions and keeps the composer disabled (fails a chat that invites the owner to type)", async () => {
		const { panel, empty } = await blocked({
			...MEMBER,
			subscription: "server",
			configured: false,
			isOwner: true,
		});
		expect(empty.text()).toContain("The assistant is not configured");
		expect(empty.text()).toContain(
			"Set the server's AI credential, then reload.",
		);
		expect(empty.findAll(".cb-suggest button")).toHaveLength(0);
		expect(panel.find("textarea").attributes("disabled")).toBeDefined();
	});

	it("tells a member who is not the owner that the assistant is unavailable, without the owner's instruction (fails a chat that tells a member to set a server credential)", async () => {
		const { empty } = await blocked({
			...MEMBER,
			subscription: "server",
			configured: false,
		});
		expect(empty.text()).toContain("The assistant is not available");
		expect(empty.text()).toContain("Ask an owner.");
		expect(empty.text()).not.toContain("credential");
	});

	it("asks a member with no linked subscription to link it, with a link to My AI agents (fails a chat that blames the server, or a missing link)", async () => {
		const { panel, empty, harness } = await blocked({
			...MEMBER,
			linked: false,
			configured: true,
		});
		expect(empty.text()).toContain(
			"Link your AI subscription to use the assistant.",
		);
		const link = empty.find("a");
		expect(link.attributes("href")).toBe("/me/agents");
		await link.trigger("click");
		expect(harness.navigate).toHaveBeenCalledWith("/me/agents");
		expect(panel.find("textarea").attributes("disabled")).toBeDefined();
	});

	it("shows the usual suggestions and an enabled composer once the access allows the assistant (fails a chat that stays blocked for a linked member)", async () => {
		const { panel, empty } = await blocked(MEMBER);
		expect(empty.findAll(".cb-suggest button").length).toBeGreaterThan(0);
		expect(panel.find("textarea").attributes("disabled")).toBeUndefined();
	});

	it("shows the usual chat in development, where the access never blocks (fails a chat that reads production off a machine subscription)", async () => {
		const { panel } = await blocked({
			...MEMBER,
			production: false,
			subscription: "machine",
			configured: true,
		});
		expect(panel.find(".cb-empty--blocked").exists()).toBe(false);
	});
});

describe("the turn error for a member with no linked subscription", () => {
	it("words the coded error itself rather than showing the sidecar's text (fails a chat that shows the raw message)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, {
			type: "run_error",
			error: "raw sidecar text",
			code: "member_credential_missing",
		});
		await nextTick();
		const text = panel.find(".error-text").text();
		expect(text).toBe("Link your AI subscription to use the assistant.");
	});

	it("keeps the sidecar's own text for an error it does not know (fails a chat that hides uncoded errors)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, { type: "run_error", error: "boom", code: "other" });
		await nextTick();
		expect(panel.find(".error-text").text()).toBe("boom");
	});
});

describe("following the access", () => {
	const never = async (): Promise<AssistantAccess | null> => null;
	function follow(
		read: () => Promise<AssistantAccess | null>,
		isOpen = ref(false),
	) {
		const hub = createChatTransport({
			send: () => true,
			reconnect: () => undefined,
			getStatus: () => "connected",
		});
		const handle = followAssistantAccess({
			read,
			chat: hub.transport,
			isPanelOpen: readonly(isOpen),
		});
		return { hub, handle, isOpen };
	}

	it("reads when the panel opens and not while it stays closed (fails a follower that polls or never reads)", async () => {
		const read = vi.fn(async () => MEMBER);
		const { handle, isOpen } = follow(read);
		await nextTick();
		expect(read).not.toHaveBeenCalled();
		isOpen.value = true;
		await vi.waitFor(() => expect(handle.access.value).toEqual(MEMBER));
		expect(read).toHaveBeenCalledTimes(1);
		handle.stop();
	});

	it("reads again when a turn ends with the link-your-subscription code, and only then (fails a follower that ignores the error, or refreshes on every error)", async () => {
		const read = vi.fn(async () => MEMBER);
		const { hub, handle } = follow(read, ref(true));
		await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
		hub.deliver({ type: "run_error", error: "x", code: "other" });
		hub.deliver({ type: "run_error", error: "x" });
		expect(read).toHaveBeenCalledTimes(1);
		hub.deliver({
			type: "run_error",
			error: "x",
			code: "member_credential_missing",
		});
		await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
		handle.stop();
	});

	it("keeps the last access when a read fails or answers something else (fails a follower that blanks the line on a hiccup)", async () => {
		const answers: Array<() => Promise<AssistantAccess | null>> = [
			async () => MEMBER,
			async () => {
				throw new Error("offline");
			},
			async () => null,
		];
		const { handle } = follow(() => (answers.shift() ?? never)(), ref(false));
		await handle.refresh();
		await handle.refresh();
		await handle.refresh();
		expect(handle.access.value).toEqual(MEMBER);
		handle.stop();
	});

	it("drops an answer a later read overtook (fails a follower that lets a slow old read overwrite a fresh one)", async () => {
		let release: (value: AssistantAccess) => void = () => undefined;
		const slow = new Promise<AssistantAccess>((resolve) => {
			release = resolve;
		});
		const reads = [() => slow, async () => ({ ...MEMBER, linked: false })];
		const { handle } = follow(() => (reads.shift() ?? never)(), ref(false));
		const first = handle.refresh();
		await handle.refresh();
		release(MEMBER);
		await first;
		expect(handle.access.value?.linked).toBe(false);
		handle.stop();
	});
});
