import { APPROVAL_MODES } from "../chat/constants/modes";
import type { ProviderStatus } from "../chat/types/settings";
import { acpProviders, parseProviderStatuses } from "../chat/utils/providers";
import type { ApprovalMode } from "./types";

/**
 * What `GET /ai/settings` answers for the guard rails: the default approval
 * modes, the Safe mode switch, the asks and local skills, with the Builder
 * capability Safe mode needs.
 */
export interface GuardRailValues {
	defaultModeClaude: ApprovalMode;
	defaultModeCodex: ApprovalMode;
	/** The one default shared by every ACP agent, never Plan only; absent from an older sidecar. */
	defaultModeAcp?: ApprovalMode;
	safeMode: boolean;
	alwaysAskDeletions: boolean;
	alwaysAskDependencies: boolean;
	alwaysAskBlockRemoval: boolean;
	allowLocalSkills: boolean;
	builderAvailable?: boolean;
	/** The providers the sidecar lists, as it sends them: it names the ACP agents of the third row. */
	providers?: unknown;
}

/** One default approval mode, saved on its own. */
export interface ModeRow {
	field: "defaultModeClaude" | "defaultModeCodex" | "defaultModeAcp";
	/** The `$dms_assistant.settings` group holding the row's label and description. */
	text: string;
	/** Whose default it is: a native provider, or every ACP agent the sidecar lists. */
	owner: "claude" | "codex" | "acp";
}

export const MODE_ROWS: readonly ModeRow[] = [
	{ field: "defaultModeClaude", text: "default_mode_claude", owner: "claude" },
	{ field: "defaultModeCodex", text: "default_mode_codex", owner: "codex" },
	{ field: "defaultModeAcp", text: "default_mode_acp", owner: "acp" },
];

/** The ACP agents the sidecar lists; none from a sidecar that lists none or is older. */
export function acpAgentsOf(values: GuardRailValues): ProviderStatus[] {
	return values.providers === undefined
		? []
		: acpProviders(parseProviderStatuses(values.providers));
}

/** The rows shown: the ACP agents' own only while the sidecar lists an agent. */
export function visibleModeRows(values: GuardRailValues): ModeRow[] {
	const hasAcp = acpAgentsOf(values).length > 0;
	return MODE_ROWS.filter((row) => row.owner !== "acp" || hasAcp);
}

/** The modes a row offers: every ACP agent's default is never Plan only. */
export function modesOf(row: ModeRow): readonly ApprovalMode[] {
	return row.owner === "acp"
		? APPROVAL_MODES.filter((mode) => mode !== "plan")
		: APPROVAL_MODES;
}

/** The switches saved on their own. */
type SavedSwitchField =
	| "safeMode"
	| "alwaysAskDependencies"
	| "alwaysAskBlockRemoval"
	| "allowLocalSkills";

/** The switch shown locked on: deleting always asks. */
export const LOCKED_SWITCH_FIELD = "alwaysAskDeletions";

/** One switch of the card. */
export interface SwitchRow {
	field: SavedSwitchField | typeof LOCKED_SWITCH_FIELD;
	/** The `$dms_assistant.settings` group holding the row's texts. */
	text: string;
	/** The key of the row's title in that group. */
	title: "label" | "title";
	/** Whether the row says its change applies to new conversations only. */
	hasHint: boolean;
	/** Whether the "always ask" heading opens at this row. */
	startsAlwaysAsk: boolean;
}

export const SWITCH_ROWS: readonly SwitchRow[] = [
	{
		field: "safeMode",
		text: "safe_mode",
		title: "label",
		hasHint: true,
		startsAlwaysAsk: false,
	},
	{
		field: LOCKED_SWITCH_FIELD,
		text: "always_ask_deletions",
		title: "label",
		hasHint: false,
		startsAlwaysAsk: true,
	},
	{
		field: "alwaysAskDependencies",
		text: "always_ask_dependencies",
		title: "label",
		hasHint: false,
		startsAlwaysAsk: false,
	},
	{
		field: "alwaysAskBlockRemoval",
		text: "always_ask_block_removal",
		title: "label",
		hasHint: false,
		startsAlwaysAsk: false,
	},
	{
		field: "allowLocalSkills",
		text: "allow_local_skills",
		title: "title",
		hasHint: true,
		startsAlwaysAsk: false,
	},
];

/** A field of the guard rails the card saves on its own. */
export type GuardRailField = ModeRow["field"] | SavedSwitchField;

function isText(value: unknown): value is string {
	return typeof value === "string";
}

/** The mode a radio group's value names, if it is one. */
export function modeOf(value: unknown): ApprovalMode | undefined {
	return isText(value)
		? APPROVAL_MODES.find((mode) => mode === value)
		: undefined;
}
