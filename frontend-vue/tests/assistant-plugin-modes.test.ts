/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computed, createApp, inject, ref } from "vue";
import { createI18n } from "vue-i18n";
import { z } from "zod";
import { assistantPlugin } from "../app/plugins/assistant";
import type { HelloMessage } from "../app/chat/types/protocol";
import * as assistantWiring from "../app/runtime/assistant-wiring";
import {
	ASSISTANT_SESSION_KEY,
	type AssistantSession,
} from "../app/runtime/assistant-session";
import type { SidecarInfoPayload } from "../app/runtime/sidecar-status";
import { CHANNEL_IDLE_STOP_MS, CHANNEL_PATH } from "../app/runtime/constants";
import { createSidePanel, type SidecarEvent } from "./support/panel-harness";
import { siteLayoutOf } from "./support/plugin-context";

const SIDECAR_INFO_PATH = "/ai/sidecar-info";
const STATUS_PATH = "/ai/status";
const encoder = new TextEncoder();

interface Started {
	reads: string[];
	posted: PostedFrame[];
	/** The paths posted to outside the tab's stream; one in `refused` fails. */
	requested: string[];
	refused: Set<string>;
	toast: ReturnType<typeof vi.fn>;
	unregisterSidePanel: ReturnType<typeof vi.fn>;
	registerCommandPaletteAssistant: ReturnType<typeof vi.fn>;
	paletteItemIds: () => string[];
	panel: ReturnType<typeof createSidePanel>;
	/** Sends one sidecar frame on the tab's stream. */
	frame: (msg: SidecarEvent) => void;
	session: () => AssistantSession | null;
}

const PostedFrameSchema = z.looseObject({
	type: z.string(),
	role: z.string().optional(),
});

type PostedFrame = z.infer<typeof PostedFrameSchema>;

const ToastSchema = z.object({
	actions: z.array(z.object({ onClick: z.function() })),
});

interface PaletteSource {
	groups: () => Array<{ items: Array<{ id: string }> }>;
}

let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

/** A stream that says it is ready at once, as the backend's channel does. */
function readyStream(): Promise<Response> {
	const body = new ReadableStream<Uint8Array>({
		start: (controller) => {
			streamController = controller;
			controller.enqueue(
				encoder.encode('event: ready\ndata: {"connectionId":"c1"}\n\n'),
			);
		},
	});
	return Promise.resolve(new Response(body, { status: 200 }));
}

function apiRead(body: SidecarInfoPayload | null, error: Error | null = null) {
	return {
		data: ref(body),
		error: ref(error),
		pending: ref(false),
		execute: async () => undefined,
		refresh: async () => undefined,
	};
}

/**
 * Runs the plugin for a signed-in user whose sidecar info answers `info`, or
 * fails with `error`, the panel open so the tab's stream connects.
 */
async function start(
	info: SidecarInfoPayload | null,
	error: Error | null = null,
): Promise<Started> {
	const reads: string[] = [];
	const posted: PostedFrame[] = [];
	const requested: string[] = [];
	const refused = new Set<string>();
	const toast = vi.fn();
	const unregisterSidePanel = vi.fn();
	const registerCommandPaletteAssistant = vi.fn();
	let source: PaletteSource | null = null;
	const panel = createSidePanel();
	panel.open();
	let mounted: () => void = () => undefined;
	const streams = vi.fn(readyStream);
	vi.stubGlobal("fetch", streams);
	vi.stubGlobal("useDmsUserSession", () => ({
		loggedIn: ref(true),
		user: ref({ _id: "u1" }),
	}));
	vi.stubGlobal("useSiteLayout", () => siteLayoutOf(["ai"]));
	vi.stubGlobal("useAuthFetch", () => ({
		$authFetch: async (path: string, init?: { body?: string }) => {
			if (init?.body === undefined) return {};
			if (path.startsWith(CHANNEL_PATH))
				posted.push(PostedFrameSchema.parse(JSON.parse(init.body)));
			else requested.push(path);
			if (refused.has(path)) throw new Error("409");
			return {};
		},
	}));
	vi.stubGlobal("useToast", () => ({ add: toast }));
	vi.stubGlobal("useDevReload", () => ({ awaitRoute: vi.fn() }));
	vi.stubGlobal("useApiData", (path: string) => {
		reads.push(path);
		return path === SIDECAR_INFO_PATH ? apiRead(info, error) : apiRead(null);
	});
	vi.stubGlobal("useSidePanel", () => panel);
	vi.stubGlobal("unregisterSidePanel", unregisterSidePanel);
	vi.stubGlobal("registerHeaderAction", vi.fn());
	vi.stubGlobal("registerCommandPaletteSource", (next: PaletteSource) => {
		source = next;
	});
	vi.stubGlobal(
		"registerCommandPaletteAssistant",
		registerCommandPaletteAssistant,
	);
	const vueApp = createApp({});
	await assistantPlugin(async () => assistantWiring)({
		provide: vi.fn(),
		vueApp,
		$i18n: Object.assign(
			createI18n({ legacy: false, locale: "en-GB", messages: {} }).global,
			{ locales: computed(() => []), setLocale: async () => {} },
		),
		hook: (_name: string, callback: () => void) => {
			mounted = callback;
		},
		runWithContext: <T>(callback: () => T) => callback(),
	});
	await flushPromises();
	mounted();
	await vi.waitFor(() => expect(reads).toContain(SIDECAR_INFO_PATH));
	if (info?.isRunning === true) {
		await vi.waitFor(() => expect(streams).toHaveBeenCalled());
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	await flushPromises();
	return {
		reads,
		posted,
		requested,
		refused,
		toast,
		unregisterSidePanel,
		registerCommandPaletteAssistant,
		paletteItemIds: () =>
			source?.groups().flatMap((group) => group.items.map((item) => item.id)) ??
			[],
		panel,
		frame: (msg) =>
			streamController?.enqueue(
				encoder.encode(`data: ${JSON.stringify(msg)}\n\n`),
			),
		session: () =>
			vueApp.runWithContext(() => inject(ASSISTANT_SESSION_KEY))?.value ?? null,
	};
}

function typesPosted(started: Started): string[] {
	return started.posted.map((msg) => msg.type);
}

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	document.body.innerHTML = "";
});

describe("the assistant for a user the backend refuses", () => {
	it("leaves no trace and says nothing when the sidecar info answers 403", async () => {
		const forbidden = Object.assign(new Error("Forbidden"), {
			statusCode: 403,
		});
		const started = await start(null, forbidden);
		await vi.waitFor(() =>
			expect(started.unregisterSidePanel).toHaveBeenCalledWith(
				"dms-assistant:assistant",
			),
		);
		expect(started.reads).toEqual([SIDECAR_INFO_PATH]);
		expect(started.toast).not.toHaveBeenCalled();
		expect(started.posted).toEqual([]);
	});
});

describe("the assistant for a user who may run the Analyst only", () => {
	it("neither polls the owner's status nor says hello as the Builder's host", async () => {
		const started = await start({ isRunning: true, modes: ["analyst"] });
		expect(started.unregisterSidePanel).not.toHaveBeenCalled();
		expect(started.reads).not.toContain(STATUS_PATH);
		expect(typesPosted(started)).not.toContain("host_state_update");
		expect(started.posted).not.toContainEqual(
			expect.objectContaining({ type: "hello", role: "host" }),
		);
	});

	it("offers no palette assistant mode, approvals or Changes page", async () => {
		const started = await start({ isRunning: true, modes: ["analyst"] });
		expect(started.registerCommandPaletteAssistant).not.toHaveBeenCalled();
		expect(started.paletteItemIds()).toEqual([
			"dms-assistant-ask",
			"dms-assistant-new",
		]);
	});
});

describe("the assistant for an owner in development", () => {
	it("polls the status, says hello as the host, and offers the Builder's entries", async () => {
		const started = await start({
			isRunning: true,
			modes: ["builder", "analyst"],
		});
		expect(started.reads).toContain(STATUS_PATH);
		expect(started.posted).toContainEqual(
			expect.objectContaining({ type: "hello", role: "host" }),
		);
		expect(typesPosted(started)).toContain("host_state_update");
		expect(started.registerCommandPaletteAssistant).toHaveBeenCalledTimes(1);
		expect(started.paletteItemIds()).toEqual([
			"dms-assistant-ask",
			"dms-assistant-new",
			"dms-assistant-approvals",
			"dms-assistant-changes",
		]);
	});
});

describe("a stream that connects with the chat open", () => {
	it("asks for the chat before it reports the page (fails a chat that waits for the host's messages to be posted)", async () => {
		const started = await start({
			isRunning: true,
			modes: ["builder", "analyst"],
		});
		const chat = started.session()?.chat;
		const hello: HelloMessage = {
			type: "hello",
			role: "chat",
			conversationId: "conv-1",
		};
		chat?.onReady(() => chat.send(hello));
		started.posted.length = 0;
		chat?.reconnect();
		await vi.waitFor(() =>
			expect(typesPosted(started)).toContain("host_state_update"),
		);
		expect(started.posted.map(({ type, role }) => role ?? type)).toEqual([
			"chat",
			"host",
			"host_state_update",
		]);
	});
});

describe("the toast of a request waiting while the panel is closed", () => {
	it("opens the conversation that asks on Review (fails if a later approvals intent replaces the open one)", async () => {
		const started = await start({
			isRunning: true,
			modes: ["builder", "analyst"],
		});
		started.panel.close();
		started.frame({
			type: "permission_request",
			conversationId: "conv-2",
			summary: "Edit a page",
		});
		await vi.waitFor(() => expect(started.toast).toHaveBeenCalledTimes(1));
		const review = ToastSchema.parse(started.toast.mock.calls[0]?.[0])
			.actions[0];
		review?.onClick();
		expect(started.panel.isOpen.value).toBe(true);
		expect(started.session()?.intents.pending.value).toEqual({
			kind: "open",
			conversationId: "conv-2",
		});
	});
});

describe("the toast of a change set applied while the panel is closed", () => {
	const UNDO_PATH = "/ai/changes/cs-7/undo";

	async function clickUndoOnceTheStreamClosed(started: Started): Promise<void> {
		vi.useFakeTimers();
		started.panel.close();
		started.frame({
			type: "change_set",
			conversationId: "conv-1",
			changeSet: {
				id: "cs-7",
				number: 7,
				conversationId: "conv-1",
				title: "Rename the page",
				state: "applied",
			},
		});
		await vi.waitFor(() => expect(started.toast).toHaveBeenCalledTimes(1));
		await vi.advanceTimersByTimeAsync(CHANNEL_IDLE_STOP_MS);
		expect(started.session()?.chat.getStatus()).toBe("disconnected");
		ToastSchema.parse(started.toast.mock.calls[0]?.[0]).actions[0]?.onClick();
		await flushPromises();
	}

	it("undoes the set though the stream has closed since (fails an Undo sent on the stream)", async () => {
		const started = await start({ isRunning: true, modes: ["builder"] });
		await clickUndoOnceTheStreamClosed(started);
		expect(started.requested).toEqual([UNDO_PATH]);
		expect(started.toast).toHaveBeenCalledTimes(1);
	});

	it("says so when the undo is refused (fails an Undo that drops the refusal)", async () => {
		const started = await start({ isRunning: true, modes: ["builder"] });
		started.refused.add(UNDO_PATH);
		await clickUndoOnceTheStreamClosed(started);
		expect(started.toast).toHaveBeenLastCalledWith(
			expect.objectContaining({
				title: "dms_assistant.panel.errors.change_set_title",
			}),
		);
	});
});
