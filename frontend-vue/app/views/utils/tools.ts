import type { ToolItem } from "../../chat/types/tool-item";

/** Where a tool acts, as the Activity eyebrow names it. */
export type ToolSource = "builder" | "code" | "web" | "project" | "assistant";

const MCP_PREFIX = /^mcp__.+?__/;
const WORD_BOUNDARY = /([a-z0-9])([A-Z])|[_-]+/g;
const BUILDER_PREFIX = "builder_";

const PROJECT_TOOLS = new Set(["typecheck", "navigate_to_page"]);

const SOURCE_ICONS: Record<ToolSource, string> = {
	builder: "i-ph-squares-four",
	code: "i-ph-terminal-window",
	web: "i-ph-globe",
	project: "i-ph-folder-simple",
	assistant: "i-ph-sparkle",
};

/** The tool's own name, without the `mcp__<server>__` namespace. */
export function bareToolName(tool: string): string {
	return tool.replace(MCP_PREFIX, "");
}

/** "builder_add_block" → "Add block", for a tool the lexicon lacks. */
export function readableToolName(tool: string): string {
	const name = bareToolName(tool);
	const words = (
		name.startsWith(BUILDER_PREFIX) && name !== BUILDER_PREFIX
			? name.slice(BUILDER_PREFIX.length)
			: name
	)
		.replace(WORD_BOUNDARY, (_match, left?: string, right?: string) =>
			left === undefined ? " " : `${left} ${right}`,
		)
		.trim()
		.toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Where a call acts, read from the item the sidecar describes it with. */
export function toolSource(item: ToolItem | undefined): ToolSource {
	switch (item?.type) {
		case "mcp_tool":
			if (item.tool.startsWith(BUILDER_PREFIX)) return "builder";
			return PROJECT_TOOLS.has(item.tool) ? "project" : "assistant";
		case "command":
		case "file_change":
		case "file_read":
		case "file_search":
			return "code";
		case "web_fetch":
		case "web_search":
			return "web";
		default:
			return "assistant";
	}
}

export function toolIcon(item: ToolItem | undefined): string {
	return SOURCE_ICONS[toolSource(item)];
}
