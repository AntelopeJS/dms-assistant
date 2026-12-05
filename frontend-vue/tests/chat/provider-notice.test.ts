/**
 * @fileoverview The notice shown when the agent cannot run.
 * @vitest-environment jsdom
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import ProviderNotice from "../../app/chat/components/ProviderNotice.vue";
import type { ProviderUnavailableCode } from "../../app/chat/types/settings";
import { CHAT_I18N_KEY } from "../../app/chat/composables/useChatI18n";
import fr from "../../i18n/locales/dms-assistant-panel-fr-FR.json";
import { createTestI18n } from "../support/i18n";
import { PANEL_STUBS } from "../support/stubs";

const ENGLISH_REASON =
	"Sign in with ChatGPT in Assistant › Settings to run Codex on your ChatGPT plan.";

function noticeText(
	code?: ProviderUnavailableCode,
	props: Record<string, string> = {},
): string {
	return mount(ProviderNotice, {
		props: { agentName: "Codex", reason: ENGLISH_REASON, code, ...props },
		global: {
			plugins: [(app) => app.provide(CHAT_I18N_KEY, createTestI18n(fr))],
			stubs: PANEL_STUBS,
		},
	}).text();
}

describe("the agent can't run notice", () => {
	it("words the ChatGPT sign-in hint in the panel's language", () => {
		const text = noticeText("codex_not_signed_in");
		expect(text).toContain("Connectez-vous avec ChatGPT");
		expect(text).not.toContain(ENGLISH_REASON);
	});

	it("shows the sidecar's own reason when the panel has no wording for it", () => {
		expect(noticeText()).toContain(ENGLISH_REASON);
	});

	it("words an ACP agent's sign-in with its command, in the panel's language (fails a notice that shows the sidecar's English reason for the code)", () => {
		const text = noticeText("acp_not_signed_in", {
			agentName: "Zeta Agent",
			signInCommand: "zeta login",
		});
		expect(text).toContain("`zeta login`");
		expect(text).toContain("Zeta Agent");
		expect(text).not.toContain(ENGLISH_REASON);
		expect(text).toMatch(/Exécutez/);
	});

	it("words a missing ACP CLI with its npm package", () => {
		const text = noticeText("acp_cli_missing", {
			agentName: "Zeta Agent",
			npmPackage: "@acme/zeta-cli",
		});
		expect(text).toContain("Installez @acme/zeta-cli pour activer Zeta Agent.");
	});
});
