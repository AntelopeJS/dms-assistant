import { check } from "../../ai.mjs";
import { COMPOSER, LAUNCHER, openChat, openDashboard } from "./panel.mjs";

/**
 * @typedef {import("../../ai.mjs").Ctx} Ctx
 * @typedef {import("../../ai.mjs").Tab} Tab
 */

const DRAWER = "[data-dms-side-panel]";
const HANDLE = "[data-dms-side-panel-handle]";
const COLUMN = ".dms-assistant-drawer-rail";
const FIXED_RAIL = "[data-dms-side-rail]";
const DRAG_PX = 100;
const SETTLE_MS = 15_000;
const TOLERANCE_PX = 1;
const FRAMES = 30;

/**
 * Where the fixed rail, the drawer and the drawer's own rail column are, measured in one frame.
 *
 * @param {Tab} tab A tab with the chat panel open
 * @returns {Promise<{ fixedRailShown: boolean, drawerLeft: number, drawerRight: number, drawerWidth: number, columnLeft: number, innerWidth: number }>} The measures
 */
function layout(tab) {
  return tab.page.evaluate(
    (/** @type {[string, string, string]} */ [drawerSelector, columnSelector, railSelector]) => {
      const rect = (/** @type {string} */ selector) => document.querySelector(selector)?.getBoundingClientRect();
      const rail = document.querySelector(railSelector);
      const drawer = rect(drawerSelector);
      const column = rect(columnSelector);
      return {
        fixedRailShown: Boolean(rail) && getComputedStyle(rail).display !== "none",
        drawerLeft: drawer?.left ?? Number.NaN,
        drawerRight: drawer?.right ?? Number.NaN,
        drawerWidth: drawer?.width ?? Number.NaN,
        columnLeft: column?.left ?? Number.NaN,
        innerWidth: window.innerWidth,
      };
    },
    [DRAWER, COLUMN, FIXED_RAIL],
  );
}

/**
 * Waits until no drawer is in the page.
 *
 * @param {Tab} tab A tab
 * @returns {Promise<void>}
 */
async function drawerGone(tab) {
  await tab.page.waitForSelector(DRAWER, { state: "detached", timeout: SETTLE_MS });
}

/**
 * Drives the drawer to one end of its width with the handle's keyboard: Home is its minimum, End its maximum.
 *
 * @param {Tab} tab A tab with the chat panel open
 * @param {"Home" | "End"} key The key
 * @returns {Promise<void>}
 */
async function resizeTo(tab, key) {
  await tab.page.locator(HANDLE).focus();
  await tab.page.keyboard.press(key);
  const attribute = key === "Home" ? "aria-valuemin" : "aria-valuemax";
  await tab.page.waitForFunction(
    (/** @type {[string, string]} */ [handleSelector, name]) => {
      const handle = document.querySelector(handleSelector);
      return Boolean(handle) && handle.getAttribute("aria-valuenow") === handle.getAttribute(name);
    },
    [HANDLE, attribute],
    { timeout: SETTLE_MS },
  );
}

/**
 * What the composer's bottom row looks like: the send button's box and the composer's box, and how many selector
 * labels are drawn at a real size.
 *
 * @param {Tab} tab A tab with the chat panel open
 * @returns {Promise<{ send: { left: number, right: number, width: number, height: number }, box: { left: number, right: number }, selectors: number, visibleLabels: number }>} The measures
 */
function composerRow(tab) {
  return tab.page.evaluate(() => {
    const send = document.querySelector(".composer-send")?.getBoundingClientRect();
    const box = document.querySelector(".cb-input")?.getBoundingClientRect();
    const labels = [...document.querySelectorAll(".cb-mode-btn__label")];
    return {
      send: { left: send?.left ?? Number.NaN, right: send?.right ?? Number.NaN, width: send?.width ?? Number.NaN, height: send?.height ?? Number.NaN },
      box: { left: box?.left ?? Number.NaN, right: box?.right ?? Number.NaN },
      selectors: labels.length,
      visibleLabels: labels.filter((label) => label.getBoundingClientRect().width > 1).length,
    };
  });
}

/**
 * Starts recording where the drawer's right edge sits against the window's, in every DOM mutation from the moment
 * the drawer exists and in each of the next frames.
 *
 * @param {Tab} tab A tab with the chat panel closed
 * @returns {Promise<void>}
 */
async function recordDrawerEdge(tab) {
  await tab.page.evaluate(`(() => {
    const edge = { samples: [], frames: 0 };
    window.dmsDrawerEdge = edge;
    const sample = (source) => {
      const drawer = document.querySelector(${JSON.stringify(DRAWER)});
      if (!drawer) return false;
      edge.samples.push({ source, right: drawer.getBoundingClientRect().right, innerWidth: window.innerWidth });
      return true;
    };
    const onFrame = () => {
      sample("frame");
      edge.frames += 1;
      if (edge.frames < ${FRAMES}) requestAnimationFrame(onFrame);
    };
    let started = false;
    new MutationObserver(() => {
      if (!sample("mutation") || started) return;
      started = true;
      requestAnimationFrame(onFrame);
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  })()`);
}

/** Journeys of the chat drawer: the rail on its left edge and the composer's row inside it. */
export const drawerJourneys = [
  {
    id: "the-open-drawer-carries-the-assistant-rail-on-its-left-edge-and-the-rail-closes-it",
    title: "on the development dashboard at 1440 pixels the open chat drawer replaces the window's rail with one on its own left edge, flush with the window's right edge; resizing the drawer moves the rail with it, and a click on the rail closes the drawer and brings the window's rail back",
    entryPoint: "the assistant rail of `ajs dms dev`, the chat drawer's rail column, and its resize handle",
    frontend: "dev",
    async run(/** @type {Ctx} */ ctx) {
      const tab = await openChat(ctx);
      await tab.page.setViewportSize({ width: 1440, height: 900 });
      await tab.visible(COMPOSER, { timeoutMs: 30_000 });
      const opened = await layout(tab);
      await ctx.verify("the drawer carries the rail on its left edge", [
        check("the window's rail is not drawn", !opened.fixedRailShown, opened),
        check("the rail column's left edge is the drawer's", Math.abs(opened.columnLeft - opened.drawerLeft) <= TOLERANCE_PX, opened),
        check("the drawer's right edge is the window's", Math.abs(opened.drawerRight - opened.innerWidth) <= TOLERANCE_PX, opened),
      ]);
      const box = await tab.page.locator(HANDLE).boundingBox();
      if (box === null) throw new Error("the drawer has no resize handle");
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await tab.page.mouse.move(x, y);
      await tab.page.mouse.down();
      await tab.page.mouse.move(x - DRAG_PX, y, { steps: 10 });
      await tab.page.mouse.up();
      const resized = await layout(tab);
      await ctx.verify("the rail travels with the drawer's resize", [
        check("the drawer is wider", resized.drawerWidth > opened.drawerWidth + DRAG_PX / 2, `${opened.drawerWidth} -> ${resized.drawerWidth}`),
        check("the rail column moved left with the drawer's edge", resized.columnLeft < opened.columnLeft - DRAG_PX / 2 && Math.abs(resized.columnLeft - resized.drawerLeft) <= TOLERANCE_PX, resized),
      ]);
      await tab.page.locator(`${COLUMN} button`).click();
      await drawerGone(tab);
      const closed = await tab.page.evaluate((selector) => {
        const rail = document.querySelector(selector)?.getBoundingClientRect();
        return { shown: Boolean(rail) && rail.width > 0, right: rail?.right ?? Number.NaN, innerWidth: window.innerWidth };
      }, FIXED_RAIL);
      await ctx.verify("a click on the drawer's rail closes the drawer", [
        check("the window's rail is back at the right edge", closed.shown && Math.abs(closed.right - closed.innerWidth) <= TOLERANCE_PX, closed),
      ]);
    },
  },
  {
    id: "the-drawer-opens-flush-with-the-window-edge-from-its-first-frame",
    title: "on the development dashboard at 1440 pixels the chat drawer's right edge is the window's right edge in every DOM mutation and every one of the first 30 frames after the launcher opens it, with no gap where the window's rail was",
    entryPoint: "the assistant launcher of `ajs dms dev` and the drawer's first frames",
    frontend: "dev",
    async run(/** @type {Ctx} */ ctx) {
      const tab = await openDashboard(ctx);
      await tab.page.setViewportSize({ width: 1440, height: 900 });
      await recordDrawerEdge(tab);
      await tab.click({ role: "button", name: LAUNCHER, exact: true });
      await tab.visible(COMPOSER, { timeoutMs: 30_000 });
      await tab.page.waitForFunction(`window.dmsDrawerEdge.frames >= ${FRAMES}`, undefined, { timeout: SETTLE_MS });
      /** @type {{ samples: { source: string, right: number, innerWidth: number }[] }} */
      const edge = await tab.page.evaluate("window.dmsDrawerEdge");
      const { samples } = edge;
      const gapped = samples.filter((sample) => Math.abs(sample.right - sample.innerWidth) > TOLERANCE_PX);
      await ctx.verify("the drawer never leaves a gap at the window's edge", [
        check("a frame was sampled", samples.some((sample) => sample.source === "frame"), samples.length),
        check("every sample has the drawer's right edge at the window's", gapped.length === 0, gapped.slice(0, 5)),
      ]);
    },
  },
  {
    id: "the-composer-keeps-its-send-button-whole-and-compacts-its-selectors-in-a-narrow-drawer",
    title: "on the development dashboard at 1440 pixels the composer's send button is a square of the same size at the drawer's narrowest as at its widest and lies inside the composer, and the selectors show their labels at the widest and only their icons at the narrowest",
    entryPoint: "the chat drawer's resize handle (Home and End), the composer's bottom row",
    frontend: "dev",
    async run(/** @type {Ctx} */ ctx) {
      const tab = await openChat(ctx);
      await tab.page.setViewportSize({ width: 1440, height: 900 });
      await resizeTo(tab, "End");
      const wide = await composerRow(tab);
      await resizeTo(tab, "Home");
      const narrow = await composerRow(tab);
      await ctx.verify("the composer's bottom row at both ends of the drawer", [
        check("the composer has its selectors", wide.selectors >= 1, wide),
        check("at the widest every selector shows its label", wide.visibleLabels === wide.selectors, wide),
        check("at the narrowest no selector shows its label", narrow.visibleLabels === 0, narrow),
        check("the send button is a square", Math.abs(narrow.send.width - narrow.send.height) <= TOLERANCE_PX, narrow.send),
        check("the send button keeps its full size", Math.abs(narrow.send.width - wide.send.width) <= TOLERANCE_PX && Math.abs(narrow.send.height - wide.send.height) <= TOLERANCE_PX, `${JSON.stringify(wide.send)} -> ${JSON.stringify(narrow.send)}`),
        check("the send button lies inside the composer", narrow.send.left >= narrow.box.left && narrow.send.right <= narrow.box.right, narrow),
      ]);
    },
  },
];
