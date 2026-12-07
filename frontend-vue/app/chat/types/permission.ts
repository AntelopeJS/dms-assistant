import type { JsonValue } from "./json";
import type { ToolItem } from "./tool-item";
import type {
	PermissionKind,
	PermissionPreview,
	PermissionRule,
} from "./protocol";

/** A permission request as the approvals dock shows it. */
export interface PermissionRequestData {
	requestId: string;
	conversationId: string;
	callId?: string;
	toolName: string;
	item: ToolItem;
	args?: JsonValue;
	summary: string;
	kind: PermissionKind;
	alwaysAsk: boolean;
	preview: PermissionPreview;
	ruleOptions: PermissionRule[];
	createdAtMs: number;
	expiresAtMs: number;
}

/** What a card lets the dock do for the request it shows. */
export interface CardHandle {
	allow: () => void;
	deny: () => void;
}

/** A request the sidecar denied for want of an answer, kept until dismissed. */
export interface ExpiredRequest {
	requestId: string;
	conversationId: string;
	toolName: string;
	item: ToolItem;
	summary: string;
	expiredAtMs: number;
}

/** What the user chose on a card, before it becomes a wire message. */
export interface PermissionAnswer {
	decision: "allow_once" | "allow_rule" | "deny";
	rule?: PermissionRule;
	feedback?: string;
	/** What the user typed on a card that asks them to type a confirmation. */
	confirmText?: string;
}
