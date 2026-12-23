/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOnboardingHarness, onboardingState } from "./support/onboarding";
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

describe("a page the server drew", () => {
	it("keeps the controller it was drawn from, and does not read the state again (fails when the block is drawn twice)", async () => {
		const { controller } = createOnboardingHarness({
			served: onboardingState(),
		});
		const { provided, api, stop } = startWithBackend(
			{ stateAnswers: [SIGNED_IN] },
			{},
			{ controller },
		);
		await flushPromises();
		expect(provided.value).toBe(controller);
		expect(api.get).not.toHaveBeenCalled();
		stop();
		expect(provided.value).toBeNull();
	});

	it("without the state reads it once hydrated, not before (fails when the browser hydrates the page with a block the server left out)", async () => {
		let mount = (): void => undefined;
		const appMounted = new Promise<void>((resolve) => {
			mount = resolve;
		});
		const { provided, api, stop } = startWithBackend(
			{ stateAnswers: [SIGNED_OUT_STATE] },
			{},
			{ appMounted },
		);
		await flushPromises();
		expect(api.get).not.toHaveBeenCalled();
		mount();
		await vi.waitFor(() => expect(provided.value?.isRead.value).toBe(true));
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
