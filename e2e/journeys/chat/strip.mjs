import { check } from "../../ai.mjs";
import { warmUp, withoutPopup } from "../../dev-dashboard.mjs";
import { writeProjectFile } from "../../seed.mjs";

/** @typedef {import("../../ai.mjs").Ctx} Ctx */

const LAUNCHER = "Assistant (Ctrl+Shift+K)";
const MOCKUP = "strip-demo";
const MOCKUP_SPEC = {
  version: 1,
  title: "Strip demo",
  pages: [
    {
      id: "orders",
      title: "Orders",
      fixtures: { orders: [{ _id: "o1", customer: "Acme" }] },
      tree: [{ type: "TableView", options: { fetchUrl: "fixture:orders", caption: "Orders", columns: { customer: { name: "Customer", type: "string" } } } }],
    },
  ],
};

/**
 * What the point at the centre of the strip's launcher hits.
 *
 * @param {import("../../ai.mjs").Tab} tab A tab on a page with the strip
 * @returns {Promise<string>} An empty string when the launcher itself, else the element that covers it
 */
function coverOfLauncher(tab) {
  return tab.page.evaluate((name) => {
    const launcher = document.querySelector(`[aria-label="${name}"]`);
    if (!launcher) return "no launcher";
    const box = launcher.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit && launcher.contains(hit) ? "" : hit ? `${hit.tagName}.${hit.className}` : "nothing";
  }, LAUNCHER);
}

/**
 * Where the strip sits against the frame's header: its top edge, the header's bottom edge the DMS publishes, and
 * whether the point just under the header's right end (where a top bar's last button sits) belongs to the strip.
 *
 * @param {import("../../ai.mjs").Tab} tab A tab on a page with the strip
 * @returns {Promise<{ railTop: number, headerBottom: number, hitsRail: boolean }>} The measures
 */
function railAgainstHeader(tab) {
  return tab.page.evaluate(() => {
    const rail = document.querySelector("[data-dms-side-rail]");
    const headerBottom = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--dms-side-panel-top"));
    const hit = document.elementFromPoint(window.innerWidth - 20, headerBottom - 4);
    return { railTop: rail ? rail.getBoundingClientRect().top : Number.NaN, headerBottom, hitsRail: Boolean(rail && hit && rail.contains(hit)) };
  });
}

/** Journeys of the assistant strip, whose trigger is moved to the page's right edge so its menu reaches under the strip, as the mockup page's menu does. */
export const stripJourneys = [
  {
    id: "the-assistant-strip-paints-above-the-dashboard-and-the-mockup-page-and-opens-the-panel",
    title: "on the development dashboard and on a mockup page the point at the centre of the assistant strip's launcher hits the launcher, not the page, and a click on it opens the chat panel",
    entryPoint: "the assistant strip of `ajs dms dev`, on /home and on /mockup",
    frontend: "dev",
    async run(/** @type {Ctx} */ ctx) {
      writeProjectFile(ctx, `mockups/${MOCKUP}/spec.json`, JSON.stringify(MOCKUP_SPEC));
      const tab = await ctx.tab();
      await withoutPopup(tab);
      await tab.signIn("admin");
      await tab.page.setViewportSize({ width: 1440, height: 900 });
      for (const path of ["/mockup?name=" + MOCKUP, "/home"]) {
        await warmUp(ctx, tab, path);
        await tab.goto(path);
        await ctx.verify(`the strip is drawn on ${path}`, [tab.visible({ role: "button", name: LAUNCHER, exact: true }, { timeoutMs: 30_000 })], { critical: true });
        const cover = await coverOfLauncher(tab);
        await ctx.verify(`the launcher is not under the page on ${path}`, [check("the point at the launcher's centre belongs to the launcher", cover === "", cover)]);
      }
      await tab.click({ role: "button", name: LAUNCHER, exact: true });
      await ctx.verify("a click on the launcher opens the chat panel", [tab.visible({ role: "textbox", name: "Message the assistant", exact: true }, { timeoutMs: 30_000 })]);
    },
  },
  {
    id: "the-assistant-strip-starts-below-the-frames-header-and-never-runs-over-it",
    title: "on the development dashboard and on a mockup page the top edge of the assistant strip is the bottom edge of the header the DMS publishes in --dms-side-panel-top, which is below the window's top, and the point at the header's right end is not inside the strip",
    entryPoint: "the assistant strip of `ajs dms dev`, on /home and on /mockup",
    frontend: "dev",
    backend: "dev",
    async run(/** @type {Ctx} */ ctx) {
      writeProjectFile(ctx, `mockups/${MOCKUP}/spec.json`, JSON.stringify(MOCKUP_SPEC));
      const tab = await ctx.tab();
      await withoutPopup(tab);
      await tab.signIn("admin");
      await tab.page.setViewportSize({ width: 1440, height: 900 });
      for (const path of ["/mockup?name=" + MOCKUP, "/home"]) {
        await warmUp(ctx, tab, path);
        await tab.goto(path);
        await ctx.verify(`the strip is drawn on ${path}`, [tab.visible({ role: "button", name: LAUNCHER, exact: true }, { timeoutMs: 30_000 })], { critical: true });
        const { railTop, headerBottom, hitsRail } = await railAgainstHeader(tab);
        await ctx.verify(`the strip starts at the header's bottom edge on ${path}`, [
          check("the header's bottom edge is below the window's top", headerBottom > 0, headerBottom),
          check("the strip's top edge is the header's bottom edge", Math.abs(railTop - headerBottom) < 1, `strip ${railTop}, header ${headerBottom}`),
          check("the point at the header's right end is not inside the strip", !hitsRail, hitsRail),
        ]);
      }
    },
  },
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
