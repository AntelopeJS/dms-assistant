/** The width of the assistant's strip, fixed at the right edge of the page. */
export const STRIP_WIDTH_PX = 40;

interface MenuPlacement {
	side?: "top" | "right" | "bottom" | "left";
	align?: "start" | "center" | "end";
}

/**
 * The `content` of a menu or popover opened from the panel: it keeps
 * its placement and shifts left, so it never reaches under the strip.
 */
export function clearOfStrip(placement: MenuPlacement = {}) {
	return { ...placement, collisionPadding: { right: STRIP_WIDTH_PX } };
}
