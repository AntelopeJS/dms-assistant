import { check } from "../../ai.mjs";
import { warmUp, withoutPopup } from "../../dev-dashboard.mjs";

/** @typedef {import("../../ai.mjs").Ctx} Ctx */

const LAUNCHER = "Assistant (Ctrl+Shift+K)";

/** Journeys of the assistant strip, whose trigger is moved to the page's right edge so its menu reaches under the strip, as the mockup page's menu does. */
export const stripJourneys = [
  {
    id: "a-dashboard-menu-at-the-right-edge-is-painted-above-the-assistant-strip",
    title: "on the development dashboard the menu of the rightmost header button opens above the assistant strip: the point at its right edge belongs to the menu, not to the strip",
    entryPoint: "the dashboard header's rightmost menu, the assistant strip of `ajs dms dev`",
    frontend: "dev",
    async run(/** @type {Ctx} */ ctx) {
      const tab = await ctx.tab();
      await withoutPopup(tab);
      await tab.signIn("admin");
      await warmUp(ctx, tab, "/home");
      await tab.goto("/home");
      await ctx.verify("the strip is drawn", [tab.visible({ role: "button", name: LAUNCHER, exact: true }, { timeoutMs: 30_000 })], { critical: true });
      await tab.page.setViewportSize({ width: 1440, height: 900 });
      await tab.page.evaluate(() => {
        const triggers = [...document.querySelectorAll("[aria-haspopup]")];
        const rightmost = triggers.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
        if (!(rightmost instanceof HTMLElement)) return;
        rightmost.style.cssText += ";position:fixed;right:4px;top:8px;z-index:30";
        rightmost.click();
      });
      await tab.page.waitForSelector("[data-reka-popper-content-wrapper]", { timeout: 15_000 }); 
      const covered = await tab.page.evaluate(() => {
        const wrapper = document.querySelector("[data-reka-popper-content-wrapper]");
        if (!wrapper) return "no menu";
        const box = wrapper.getBoundingClientRect();
        const hit = document.elementFromPoint(box.right - 4, box.top + box.height / 2);
        return hit && wrapper.contains(hit) ? "" : hit ? hit.tagName + "." + hit.className : "nothing";
      });
      await ctx.verify("the menu's right edge is not under the strip", [check("the point at the menu's right edge belongs to the menu", covered === "", covered)]);
    },
  },
];
