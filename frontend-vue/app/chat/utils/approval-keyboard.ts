export type ApprovalKeyAction = "allow" | "deny" | "next" | "previous";

/** The slice of a keyboard event the approvals dock reads. */
export interface ApprovalKeyInput {
	key: string;
	shiftKey: boolean;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
	/** The key went to a text field (a suggestion, a name to type): it is text. */
	isTextTarget: boolean;
}

const ACTION_BY_KEY: ReadonlyMap<string, ApprovalKeyAction> = new Map([
	["enter", "allow"],
	["n", "deny"],
	["j", "next"],
	["k", "previous"],
]);

/** ↵ allows, N denies, J and K move between requests; anything else is not ours. */
export function approvalKeyAction(
	input: ApprovalKeyInput,
): ApprovalKeyAction | null {
	if (input.isTextTarget) return null;
	if (input.metaKey || input.ctrlKey || input.altKey || input.shiftKey)
		return null;
	return ACTION_BY_KEY.get(input.key.toLowerCase()) ?? null;
}

/** How long a card is shown before ↵ allows it: a press any sooner was meant for something else. */
export const UNREAD_CARD_MS = 500;

const TYPING_KEYS: ReadonlySet<string> = new Set(["Dead", "Process"]);

/** Whether a key the dock has no use for writes text: the person is typing a message. */
export function isTypingKey(input: ApprovalKeyInput): boolean {
	if (input.isTextTarget || input.metaKey || input.ctrlKey || input.altKey)
		return false;
	if (approvalKeyAction(input) !== null || input.key === " ") return false;
	return input.key.length === 1 || TYPING_KEYS.has(input.key);
}

const TEXT_TARGET_SELECTOR =
	"input:not([type='radio']), textarea, select, [contenteditable]:not([contenteditable='false'])";

/** Whether the element takes typed text, so the dock's letter keys stay text. */
export function isTextTarget(target: EventTarget | null): boolean {
	return (
		target instanceof Element && target.closest(TEXT_TARGET_SELECTOR) !== null
	);
}

/** Whether the element is a button or a link, which acts on its own keys. */
export function isControlTarget(target: EventTarget | null): boolean {
	return target instanceof Element && target.closest("button, a") !== null;
}

/** The index after moving by `step` within `total`, wrapping around. */
export function stepIndex(
	current: number,
	step: number,
	total: number,
): number {
	if (total === 0) return 0;
	return (((current + step) % total) + total) % total;
}
