import type { ApprovalMode } from "../types/protocol";

/** The approval modes both providers offer, in the order the composer lists them. */
export const APPROVAL_MODES: readonly ApprovalMode[] = [
	"normal",
	"auto",
	"acceptEdits",
	"plan",
];
