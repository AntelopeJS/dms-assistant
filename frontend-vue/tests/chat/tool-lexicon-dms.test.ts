import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../app/chat/types/json";
import type { ToolItem } from "../../app/chat/types/tool-item";
import { describeTool, toolVerb } from "../../app/chat/utils/tool-lexicon";

const echo = (key: string): string => key;

function mcp(tool: string, args: JsonObject = {}): ToolItem {
	return { type: "mcp_tool", server: "dms", tool, args };
}

describe("the tool lexicon names the design and mockup tools", () => {
	it.each([
		["page_verify_submit", "verify_page_submit", false],
		["design_get", "read_design", true],
		["design_update", "update_design", false],
		["builder_create_frontend_layer", "create_frontend_layer", false],
		["builder_set_connection_access", "set_connection_access", false],
		["mockup_module_catalog", "browse_modules", true],
		["mockup_install_modules", "install_modules", false],
		["mockup_export_pdf", "export_mockup_pdf", false],
		["mockup_convert_to_component", "convert_to_component", false],
		["mockup_link_component", "link_component", false],
		["mockup_annotations", "read_annotations", true],
		["mockup_from_page", "mock_up_page", false],
		["mockup_patch_spec", "patch_mockup", false],
		["mockup_resolve_annotation", "resolve_annotation", false],
		["mockup_write_spec", "write_mockup", false],
		["mockup_build_run", "read_mockup_build", true],
		["mockup_report_build", "report_mockup_build", false],
	])(
		"names %s by its verb, not by its raw name, and keeps its read or change kind",
		(name, verb, isReadOnly) => {
			const description = describeTool(mcp(name));
			expect(description.verbKey).toBe(verb);
			expect(toolVerb(description, echo)).toBe(`dms_assistant.tools.${verb}`);
			expect(description.icon).not.toBe("i-ph-wrench");
			expect(description.isReadOnly).toBe(isReadOnly);
		},
	);

	it("reads the mockup a mockup tool works on from its `mockup` argument", () => {
		expect(
			describeTool(
				mcp("mockup_patch_spec", { mockup: "checkout", operations: [] }),
			).target,
		).toBe("checkout");
		expect(
			describeTool(
				mcp("mockup_link_component", {
					mockup: "checkout",
					component: "LoyaltyBanner",
				}),
			).target,
		).toBe("checkout · LoyaltyBanner");
		expect(
			describeTool(mcp("mockup_export_pdf", { name: "checkout" })).target,
		).toBe("checkout");
		expect(
			describeTool(mcp("mockup_from_page", { pageRef: "/books" })).target,
		).toBe("/books");
	});
});
