/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { installApprovalTitle } from "../app/runtime/approval-title";
import { installCurrentPageTracker } from "../app/runtime/current-page";
import { BLOCK_SETTLE_BUDGET_MS } from "../app/runtime/block-health";
import { installNavigationCompleteEmitter } from "../app/runtime/navigation-complete";

function navigate(url: string): void {
	document.dispatchEvent(
		new CustomEvent("inertia:navigate", {
			detail: { page: { url } },
		}),
	);
}

async function flushMutations(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("Inertia host navigation", () => {
	it("reports the initial pathname and completed visits, then unsubscribes", () => {
		window.history.replaceState({}, "", "/initial?tab=one#section");
		const send = vi.fn();
		const stop = installCurrentPageTracker({ send });
		expect(send).toHaveBeenLastCalledWith({
			type: "host_state_update",
			currentPage: { path: "/initial" },
		});
		navigate("/other/deep?tab=two#anchor");
		expect(send).toHaveBeenLastCalledWith({
			type: "host_state_update",
			currentPage: { path: "/other/deep" },
		});
		stop();
		navigate("/ignored");
		expect(send).toHaveBeenCalledTimes(2);
	});

	it("carries the document title and reports a title rendered after navigation", async () => {
		window.history.replaceState({}, "", "/orders");
		document.title = "Orders";
		const send = vi.fn();
		const stop = installCurrentPageTracker({ send });
		expect(send).toHaveBeenLastCalledWith({
			type: "host_state_update",
			currentPage: { path: "/orders", title: "Orders" },
		});
		navigate("/customers");
		document.title = "Customers";
		await flushMutations();
		expect(send).toHaveBeenLastCalledWith({
			type: "host_state_update",
			currentPage: { path: "/customers", title: "Customers" },
		});
		const sentCount = send.mock.calls.length;
		document.title = "Customers";
		await flushMutations();
		expect(send).toHaveBeenCalledTimes(sentCount);
		stop();
		document.title = "Ignored";
		await flushMutations();
		expect(send).toHaveBeenCalledTimes(sentCount);
		document.title = "";
	});

	it("emits completion at once after navigation, announcing the block report, and removes its event listener", () => {
		const send = vi.fn();
		const stop = installNavigationCompleteEmitter({ send });
		expect(send).not.toHaveBeenCalled();
		navigate("https://example.test/finished?view=graph#node");
		expect(send).toHaveBeenCalledExactlyOnceWith({
			type: "host_navigation_complete",
			path: "/finished?view=graph",
			blocksWithinMs: BLOCK_SETTLE_BUDGET_MS,
		});
		stop();
		navigate("/ignored");
		expect(send).toHaveBeenCalledTimes(1);
	});

	describe("block report", () => {
		beforeEach(() => {
			document.body.replaceChildren();
			vi.useFakeTimers();
		});

		afterEach(() => {
			vi.useRealTimers();
		});

		function addChart(state: string): HTMLElement {
			const element = document.createElement("div");
			element.setAttribute("data-dms-block-state", state);
			element.setAttribute("data-dms-block-type", "ChartCard");
			element.setAttribute("data-dms-block", "revenue");
			document.body.append(element);
			return element;
		}

		it("follows the completion with the blocks showing no data", async () => {
			addChart("empty");
			const send = vi.fn();
			const stop = installNavigationCompleteEmitter({ send });
			navigate("/sales");
			await vi.advanceTimersByTimeAsync(BLOCK_SETTLE_BUDGET_MS);
			expect(send).toHaveBeenLastCalledWith({
				type: "host_page_blocks",
				path: "/sales",
				status: "settled",
				checked: 1,
				blocks: [{ path: "revenue", type: "ChartCard", state: "empty" }],
			});
			stop();
		});

		it("reports the first page as superseded when a second navigation starts", async () => {
			addChart("loading");
			const send = vi.fn();
			const stop = installNavigationCompleteEmitter({ send });
			navigate("/first");
			await vi.advanceTimersByTimeAsync(100);
			navigate("/second");
			await vi.advanceTimersByTimeAsync(0);
			expect(send).toHaveBeenCalledWith(
				expect.objectContaining({
					type: "host_page_blocks",
					path: "/first",
					status: "superseded",
				}),
			);
			stop();
		});

		it("reports nothing once stopped", async () => {
			const send = vi.fn();
			const stop = installNavigationCompleteEmitter({ send });
			navigate("/sales");
			stop();
			await vi.advanceTimersByTimeAsync(BLOCK_SETTLE_BUDGET_MS);
			expect(send).toHaveBeenCalledTimes(1);
		});
	});
});

describe("the page tracker on a mockup", () => {
	it("names a mockup page after the mockup's title, which follows a rename (fails when the page keeps the document's \"Mockup\")", async () => {
		window.history.replaceState({}, "", "/mockup?name=demo");
		document.title = "Mockup · DMS";
		const heading = document.createElement("h1");
		heading.setAttribute("data-dms-mockup-title", "");
		heading.textContent = "Order desk";
		document.body.append(heading);
		const send = vi.fn();
		const stop = installCurrentPageTracker({ send });
		expect(send).toHaveBeenLastCalledWith({
			type: "host_state_update",
			currentPage: { path: "/mockup", title: "Order desk" },
		});
		heading.textContent = "Order desk v2";
		await flushMutations();
		expect(send).toHaveBeenLastCalledWith({
			type: "host_state_update",
			currentPage: { path: "/mockup", title: "Order desk v2" },
		});
		stop();
		heading.remove();
		document.title = "";
	});
});

describe("the page tracker while a mockup is renamed", () => {
	it("keeps naming the page after the title being typed, not the document's \"Mockup\" (fails when the heading's input is not read)", () => {
		window.history.replaceState({}, "", "/mockup?name=demo");
		document.title = "Mockup · DMS";
		const heading = document.createElement("h1");
		heading.setAttribute("data-dms-mockup-title", "");
		const input = document.createElement("input");
		input.value = "Order desk";
		heading.append(input);
		document.body.append(heading);
		const send = vi.fn();
		const stop = installCurrentPageTracker({ send });
		expect(send).toHaveBeenLastCalledWith({
			type: "host_state_update",
			currentPage: { path: "/mockup", title: "Order desk" },
		});
		stop();
		heading.remove();
		document.title = "";
	});
});

describe("current page title with approvals waiting", () => {
	it("reports the page title without the approval prefix while approvals wait", async () => {
		window.history.replaceState({}, "", "/orders");
		document.title = "Orders";
		const send = vi.fn();
		const stopTracker = installCurrentPageTracker({ send });
		const stopTitle = installApprovalTitle({
			pendingApprovals: ref(2),
			t: () => "Approval needed",
		});
		await flushMutations();
		expect(document.title).toBe("(2) Approval needed · Orders");
		for (const [message] of send.mock.calls)
			expect(message.currentPage.title).toBe("Orders");
		const sentCount = send.mock.calls.length;
		document.title = "Customers";
		await flushMutations();
		expect(send.mock.calls.length).toBeGreaterThan(sentCount);
		expect(send).toHaveBeenLastCalledWith({
			type: "host_state_update",
			currentPage: { path: "/orders", title: "Customers" },
		});
		stopTitle();
		stopTracker();
		document.title = "";
	});
});
