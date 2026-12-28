import { vi } from "vitest";
import { type Harness, sentOfType } from "./panel-harness";

const READING_MS = 500;
let skippedMs = 0;

/** Puts the clock a card's reading time is measured on under `readCard`. */
export function holdTheReadingClock(): void {
	skippedMs = 0;
	const now = performance.now.bind(performance);
	vi.spyOn(performance, "now").mockImplementation(() => now() + skippedMs);
}

/** Lets the time pass that a person needs to see the card. */
export function readCard(): void {
	skippedMs += READING_MS;
}

export function focusOn(element: Element | undefined): HTMLElement {
	if (!(element instanceof HTMLElement)) throw new Error("nothing to focus");
	element.focus();
	return element;
}

/** Presses a key as a browser does: Enter and Space click the button they land on unless the page took them. */
export function pressLikeBrowser(
	target: Element,
	key: string,
	repeat = false,
): void {
	const isLeft = target.dispatchEvent(
		new KeyboardEvent("keydown", {
			key,
			repeat,
			bubbles: true,
			cancelable: true,
		}),
	);
	const isClick = isLeft && ["Enter", " "].includes(key);
	if (isClick && target instanceof HTMLButtonElement) target.click();
}

export function decisionsOf(harness: Harness): unknown[] {
	return sentOfType(harness, "permission_response").map((msg) => msg.decision);
}
