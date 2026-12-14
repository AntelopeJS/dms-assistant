/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	dashboardRegistrations,
	resetBrowser,
	SIGNED_IN,
	SIGNED_OUT_STATE,
	startWithBackend,
} from "./support/onboarding-host";

afterEach(resetBrowser);

describe("starting the connect controller", () => {
	it("provides it, reads the state once, and registers nothing on the dashboard's overlays or dock", async () => {
		const { provided, stop } = startWithBackend({
			stateAnswers: [SIGNED_IN],
		});
		expect(provided.value).not.toBeNull();
		await vi.waitFor(() => expect(provided.value?.isRead.value).toBe(true));
		expect(provided.value?.works.value).toBe(true);
		expect(dashboardRegistrations()).toEqual({ overlays: [], widgets: [] });
		stop();
		expect(provided.value).toBeNull();
	});

	it("leaves the controller unread when the backend does not answer, and reads again on the next load", async () => {
		const { provided, stop } = startWithBackend({
			stateAnswers: [
				async () => {
					throw new Error("503");
				},
				SIGNED_OUT_STATE,
			],
		});
		await flushPromises();
		expect(provided.value?.isRead.value).toBe(false);

		await provided.value?.load();
		expect(provided.value?.isRead.value).toBe(true);
		expect(provided.value?.works.value).toBe(false);
		stop();
	});
});

describe("?assistant=connect", () => {
	it("takes the tab to the Settings page, where the block shows, once the app is mounted", async () => {
		window.history.pushState({}, "", "/home?assistant=connect&tab=open");
		const { replace, stop } = startWithBackend(
			{ stateAnswers: [SIGNED_OUT_STATE] },
			{ assistant: "connect", tab: "open" },
		);
		await vi.waitFor(() => expect(replace).toHaveBeenCalled());
		expect(replace).toHaveBeenCalledExactlyOnceWith("/modules/ai/settings");
		stop();
	});

	it("leaves a page with no link where it is", async () => {
		const { replace, stop } = startWithBackend({
			stateAnswers: [SIGNED_OUT_STATE],
		});
		await flushPromises();
		expect(replace).not.toHaveBeenCalled();
		stop();
	});
});
