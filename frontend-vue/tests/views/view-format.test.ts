import { describe, expect, it } from "vitest";
import type { ToolItem } from "../../app/chat/types/tool-item";
import { formatMoment, type MomentOptions } from "../../app/views/utils/moment";
import {
	bareToolName,
	readableToolName,
	toolIcon,
	toolSource,
} from "../../app/views/utils/tools";

const NOW_MS = Date.UTC(2026, 8, 29, 15, 30);
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function options(): MomentOptions {
	return {
		format: (intlOptions) =>
			new Intl.DateTimeFormat("en-US", {
				...intlOptions,
				timeZone: "UTC",
				hourCycle: "h23",
			}),
		t: (key, params) => `${key.split(".").at(-1)} ${String(params?.time)}`,
		nowMs: NOW_MS,
	};
}

describe("formatMoment", () => {
	it("says today and yesterday with the time", () => {
		expect(formatMoment(NOW_MS - HOUR_MS, options())).toBe("today 14:30");
		expect(formatMoment(NOW_MS - DAY_MS, options())).toBe("yesterday 15:30");
	});

	it("says yesterday in the first hour of the day after the clocks go forward (fails if yesterday is counted as 24 hours back)", () => {
		const paris = (nowMs: number): MomentOptions => ({
			...options(),
			format: (intlOptions) =>
				new Intl.DateTimeFormat("en-US", {
					...intlOptions,
					timeZone: "Europe/Paris",
					hourCycle: "h23",
				}),
			nowMs,
		});
		expect(
			formatMoment(
				Date.parse("2026-03-29T21:00:00+02:00"),
				paris(Date.parse("2026-03-30T00:30:00+02:00")),
			),
		).toBe("yesterday 21:00");
	});

	it("names the weekday within the week, then the day", () => {
		expect(formatMoment(NOW_MS - 3 * DAY_MS, options())).toBe("Sat 15:30");
		expect(formatMoment(NOW_MS - 10 * DAY_MS, options())).toBe("Sep 19");
		expect(formatMoment(NOW_MS - 400 * DAY_MS, options())).toBe("Aug 25, 2025");
	});
});

describe("tool names", () => {
	it("drops the MCP namespace", () => {
		expect(bareToolName("mcp__dms-builder__builder_add_block")).toBe(
			"builder_add_block",
		);
	});

	it("writes an unknown tool as words", () => {
		expect(readableToolName("mcp__dms-builder__builder_add_block")).toBe(
			"Add block",
		);
		expect(readableToolName("command_execution")).toBe("Command execution");
	});

	it("places a call in its source by its item", () => {
		const mcp = (tool: string): ToolItem => ({
			type: "mcp_tool",
			server: "dms-builder",
			tool,
			args: {},
		});
		expect(toolSource(mcp("builder_add_block"))).toBe("builder");
		expect(toolSource(mcp("typecheck"))).toBe("project");
		expect(toolSource(mcp("navigate_to_page"))).toBe("project");
		expect(toolSource(mcp("list_pages"))).toBe("assistant");
		expect(toolSource({ type: "command", command: "ls" })).toBe("code");
		expect(toolSource({ type: "file_change", changes: [] })).toBe("code");
		expect(toolSource({ type: "file_read", path: "a.ts" })).toBe("code");
		expect(
			toolSource({
				type: "file_search",
				scope: "folder",
				pattern: "",
				path: "src",
			}),
		).toBe("code");
		expect(toolSource({ type: "web_fetch", url: "https://a.dev" })).toBe("web");
		expect(toolSource({ type: "web_search", query: "dms" })).toBe("web");
		expect(toolSource({ type: "tool", name: "Something", args: {} })).toBe(
			"assistant",
		);
		expect(toolSource(undefined)).toBe("assistant");
	});

	it("draws the icon of the source", () => {
		expect(toolIcon({ type: "command", command: "ls" })).toBe(
			"i-ph-terminal-window",
		);
		expect(toolIcon(undefined)).toBe("i-ph-sparkle");
	});
});
