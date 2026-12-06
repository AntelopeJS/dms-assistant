/**
 * @fileoverview A tool call the DMS refused because it reaches data hidden from AI.
 * @vitest-environment jsdom
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import ToolRow from "../../app/chat/components/ToolRow.vue";
import { CHAT_I18N_KEY } from "../../app/chat/composables/useChatI18n";
import type { ToolCallMessage } from "../../app/chat/types/conversation";
import type { JsonValue } from "../../app/chat/types/json";
import en from "../../i18n/locales/dms-assistant-panel-en-GB.json";
import { createTestI18n } from "../support/i18n";
import { PANEL_STUBS } from "../support/stubs";

const ACTION_REFUSAL = JSON.stringify({
	ok: false,
	error: {
		code: "redacted",
		detail: "Hidden from AI, so no agent reads or writes it: salary.",
	},
});
const DATA_REFUSAL = JSON.stringify({
	ok: false,
	status: 400,
	error: { error: "redacted", detail: "The column is hidden from AI." },
});
const OTHER_REFUSAL = JSON.stringify({
	ok: false,
	error: { code: "expired", detail: "The member did not answer." },
});

function toolWith(result: JsonValue): ToolCallMessage {
	return {
		id: "m-1",
		role: "tool",
		callId: "call-1",
		toolName: "mcp__dms-assistant__propose_action",
		item: {
			type: "mcp_tool",
			server: "dms-assistant",
			tool: "propose_action",
			args: {},
		},
		args: {},
		result,
		status: "error",
		timestampMs: 0,
	};
}

function mountRow(result: JsonValue) {
	return mount(ToolRow, {
		props: { tool: toolWith(result), state: "failed", waiting: null },
		global: {
			plugins: [(app) => app.provide(CHAT_I18N_KEY, createTestI18n(en))],
			stubs: PANEL_STUBS,
		},
	});
}

const NOTICE = en.dms_assistant.panel.tool.hidden_from_ai;

describe("a tool call the DMS refused for data hidden from AI", () => {
	it("says so on the row, closed, for an action tool's refusal in Claude's and Codex's result shapes (fails a row that shows it only in the raw JSON)", () => {
		expect(
			mountRow([{ type: "text", text: ACTION_REFUSAL }])
				.find(".cb-tool__hidden")
				.text(),
		).toBe(NOTICE);
		expect(
			mountRow({ content: [{ type: "text", text: ACTION_REFUSAL }] })
				.find(".cb-tool__hidden")
				.text(),
		).toBe(NOTICE);
	});

	it("says so for a data tool's refusal, which names its reason `error` (fails a check that reads only `code`)", () => {
		expect(mountRow(DATA_REFUSAL).find(".cb-tool__hidden").text()).toBe(NOTICE);
	});

	it("says nothing of hidden data for another refusal (fails a row that blames every failure on hidden fields)", () => {
		expect(mountRow(OTHER_REFUSAL).find(".cb-tool__hidden").exists()).toBe(
			false,
		);
		expect(mountRow("not json").find(".cb-tool__hidden").exists()).toBe(false);
	});
});
