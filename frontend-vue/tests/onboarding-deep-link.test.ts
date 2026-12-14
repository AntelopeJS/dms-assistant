import { describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import { isConnectLink } from "../app/onboarding/deep-link";
import { installDeepLink } from "../app/onboarding/runtime";

describe("?assistant=connect", () => {
	it("asks for the connect block, and nothing else does", () => {
		expect(isConnectLink("http://dms.test/orders?assistant=connect")).toBe(
			true,
		);
		expect(isConnectLink("http://dms.test/orders?assistant=chat")).toBe(false);
		expect(isConnectLink("http://dms.test/orders?tab=connect")).toBe(false);
	});

	it("goes to the Settings page on load and after a later client navigation, dropping the other parameters of the page it leaves (fails a link that still opens a popup or keeps the page's query)", async () => {
		const href = ref("http://dms.test/orders?assistant=connect&tab=open");
		const param = ref<string | undefined>("connect");
		const replace = vi.fn((path: string) => {
			href.value = `http://dms.test${path}`;
			param.value = undefined;
		});
		const stop = installDeepLink({
			href: () => href.value,
			param: () => param.value,
			replace,
		});
		expect(replace).toHaveBeenLastCalledWith("/modules/ai/settings");
		await nextTick();

		href.value = "http://dms.test/customers?assistant=connect#list";
		param.value = "connect";
		await nextTick();
		expect(replace).toHaveBeenCalledTimes(2);
		expect(replace).toHaveBeenLastCalledWith("/modules/ai/settings");
		stop();
	});

	it("leaves a page whose assistant parameter asks for nothing alone", async () => {
		const replace = vi.fn();
		const stop = installDeepLink({
			href: () => "http://dms.test/orders?assistant=chat",
			param: () => "chat",
			replace,
		});
		await nextTick();
		expect(replace).not.toHaveBeenCalled();
		stop();
	});
});
