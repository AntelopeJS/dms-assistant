/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ref } from "vue";
import { installApprovalTitle, pageTitle } from "../app/runtime/approval-title";

const t = (key: string): string =>
	key === "dms_assistant.panel.title.approval_needed" ? "Approval needed" : key;

async function flushMutations(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("approval tab title", () => {
	beforeEach(() => {
		document.title = "Orders";
	});

	afterEach(() => {
		document.title = "";
	});

	it("leaves the title alone while no approval waits", () => {
		const stop = installApprovalTitle({ pendingApprovals: ref(0), t });
		expect(document.title).toBe("Orders");
		stop();
	});

	it("prefixes the count and follows it up and down", async () => {
		const pendingApprovals = ref(2);
		const stop = installApprovalTitle({ pendingApprovals, t });
		expect(document.title).toBe("(2) Approval needed · Orders");
		pendingApprovals.value = 3;
		await flushMutations();
		expect(document.title).toBe("(3) Approval needed · Orders");
		stop();
	});

	it("restores the plain title once the count drops to zero, never leaving a prefix behind", async () => {
		const pendingApprovals = ref(1);
		const stop = installApprovalTitle({ pendingApprovals, t });
		pendingApprovals.value = 0;
		await flushMutations();
		expect(document.title).toBe("Orders");
		stop();
	});

	it("prefixes the new page title the host sets while approvals wait, never stacking the prefix twice", async () => {
		const stop = installApprovalTitle({ pendingApprovals: ref(2), t });
		document.title = "Customers";
		await flushMutations();
		expect(document.title).toBe("(2) Approval needed · Customers");
		document.title = "Customers";
		await flushMutations();
		expect(document.title).toBe("(2) Approval needed · Customers");
		stop();
	});

	it("restores the page title the host set last, not the one it first saw", async () => {
		const pendingApprovals = ref(1);
		const stop = installApprovalTitle({ pendingApprovals, t });
		document.title = "Customers";
		await flushMutations();
		pendingApprovals.value = 0;
		await flushMutations();
		expect(document.title).toBe("Customers");
		stop();
	});

	it("reports the plain page title while the tab title is prefixed", () => {
		const stop = installApprovalTitle({ pendingApprovals: ref(2), t });
		expect(document.title).toBe("(2) Approval needed · Orders");
		expect(pageTitle()).toBe("Orders");
		stop();
		expect(pageTitle()).toBe("Orders");
	});

	it("drops the separator when the page has no title", () => {
		document.title = "";
		const stop = installApprovalTitle({ pendingApprovals: ref(1), t });
		expect(document.title).toBe("(1) Approval needed");
		expect(pageTitle()).toBe("");
		stop();
		expect(document.title).toBe("");
	});

	it("removes the prefix when stopped and stays quiet afterwards", async () => {
		const pendingApprovals = ref(1);
		const stop = installApprovalTitle({ pendingApprovals, t });
		stop();
		expect(document.title).toBe("Orders");
		pendingApprovals.value = 4;
		document.title = "Customers";
		await flushMutations();
		expect(document.title).toBe("Customers");
	});
});
