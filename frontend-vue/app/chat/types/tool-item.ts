/**
 * @fileoverview The provider-neutral tool item the sidecar sends with every
 * call, mirrored by hand from sidecar/src/protocol/tool-items.ts: the chat
 * draws an item, never a provider's tool name.
 */
import type { JsonObject } from "./json";

/** One `old → new` replacement of an edit. */
export interface ReplaceStep {
	oldText: string;
	newText: string;
	replaceAll: boolean;
}

export type PatchKind = "add" | "delete" | "update";

/** What a change does to its file. */
export type FileEdit =
	| { type: "write"; content: string }
	| { type: "replace"; steps: ReplaceStep[] }
	| { type: "patch"; kind: PatchKind; diff: string }
	| { type: "notebook" };

/** One file a change writes, and where it moves the file to when it does. */
export interface FileChange {
	path: string;
	movePath?: string;
	edit: FileEdit;
}

/** A step of the agent's todo list, in whatever status a provider reported. */
export interface TodoStep {
	content: string;
	activeForm?: string;
	status: string;
}

export type FileSearchScope = "names" | "contents" | "folder";

/** A tool call as the chat draws it, whatever provider made it. */
export type ToolItem =
	| { type: "command"; command: string }
	| { type: "file_change"; changes: FileChange[] }
	| { type: "file_read"; path: string }
	| {
			type: "file_search";
			scope: FileSearchScope;
			pattern: string;
			path: string;
	  }
	| { type: "web_search"; query: string }
	| { type: "web_fetch"; url: string }
	| { type: "todo"; todos: TodoStep[] }
	| { type: "plan"; plan: string }
	| { type: "subagent"; description: string }
	| { type: "skill"; name: string }
	| { type: "tool_search"; query: string }
	| { type: "mcp_tool"; server: string; tool: string; args: JsonObject }
	| { type: "tool"; name: string; args: JsonObject };

export type ToolItemType = ToolItem["type"];
export type ToolItemOf<T extends ToolItemType> = Extract<ToolItem, { type: T }>;
