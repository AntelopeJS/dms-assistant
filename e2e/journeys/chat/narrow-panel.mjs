import { join } from "node:path";
import { check } from "../../ai.mjs";
import { projectRoot } from "../../seed.mjs";
import { putSettings } from "../settings/helpers.mjs";
import { scriptedTurn, withMockClaude } from "./mock-claude.mjs";
import { ALLOW_EDIT, openChat, send, TURN_TIMEOUT_MS } from "./panel.mjs";

/**
 * @typedef {import("../../ai.mjs").Ctx} Ctx
 * @typedef {import("../../ai.mjs").Tab} Tab
 */

/** The narrowest chat the side panel gives the assistant. */
const MIN_PANEL_PX = 360;
const WIDE_PANEL_PX = 720;
const MENU_MAX_PX = 420;
const OPEN_MENU = '[role="menu"][data-state="open"]';
/**
 * Where a step's screenshots go: the step's evidence, or the folder `E2E_SHOT_DIR` names.
 *
 * @param {Ctx} ctx The journey
 * @param {string} name The step
 * @returns {string} A directory
 */
function shotDir(ctx, name) {
  return process.env.E2E_SHOT_DIR ?? ctx.step(name);
}

const NOTE = "notes/narrow.md";

/**
 * Fixes the assistant panel's width through the host's side panel width, as its resize handle would.
 *
 * @param {Tab} tab The tab, with the panel open
 * @param {number} width The width in pixels
 * @returns {Promise<void>}
 */
async function setPanelWidth(tab, width) {
  const measured = await tab.page.evaluate((px) => {
    const panel = document.querySelector(".dms-assistant-panel");
    if (!panel) return Number.NaN;
    const side = panel.closest("aside");
    if (!(side instanceof HTMLElement)) return Number.NaN;
    side.style.setProperty("--dms-side-panel-width", `${px}px`);
    side.style.width = `${px}px`;
    side.style.maxWidth = "none";
    const extra = panel.getBoundingClientRect().width - px;
    side.style.width = `${px - extra}px`;
    return panel.getBoundingClientRect().width;
  }, width);
  if (!(Math.abs(measured - width) <= 1)) throw new Error(`the panel is ${measured} px wide, not ${width}`);
}

/**
 * Where each button of the approval card sits against the card, and whether its label is whole.
 *
 * @param {Tab} tab The tab, with an approval card shown
 * @returns {Promise<{ overflowing: string[], suggestBelow: boolean, onOneLine: boolean }>} The measures
 */
function approvalLayout(tab) {
  return tab.page.evaluate(() => {
    const card = document.querySelector(".perm");
    if (!card) return { overflowing: ["no card"], suggestBelow: false, onOneLine: false };
    const bounds = card.getBoundingClientRect();
    const buttons = [...card.querySelectorAll(".perm__foot button, .perm__suggest-row button")];
    const overflowing = buttons
      .filter((button) => {
        const box = button.getBoundingClientRect();
        const labels = [...button.querySelectorAll("span")].some((label) => label.scrollWidth > label.clientWidth + 1);
        return box.left < bounds.left - 0.5 || box.right > bounds.right + 0.5 || labels;
      })
      .map((button) => button.textContent?.trim() ?? "");
    const suggest = card.querySelector(".perm__foot > button");
    const deny = card.querySelector(".perm__deny");
    const suggestBox = suggest?.getBoundingClientRect();
    const denyBox = deny?.getBoundingClientRect();
    return {
      overflowing,
      suggestBelow: Boolean(suggestBox && denyBox && suggestBox.top >= denyBox.bottom - 1),
      onOneLine: Boolean(suggestBox && denyBox && Math.abs(suggestBox.top - denyBox.top) < 8),
    };
  });
}

/**
 * What the opened composer menu measures against the panel.
 *
 * @param {Tab} tab The tab, with the panel open
 * @param {number} index Which selector of the composer's bottom row
 * @param {string} shot Where to save a screenshot of the open menu
 * @returns {Promise<{ menu: number, panel: number, overflowing: boolean }>} The widths and whether a line spills out of the menu
 */
async function openedMenu(tab, index, shot) {
  await tab.page.locator(".cb-mode-btn").nth(index).click();
  await tab.page.locator(OPEN_MENU).waitFor({ state: "visible" });
  const measures = await tab.page.evaluate(() => {
    const menu = document.querySelector('[role="menu"][data-state="open"]');
    const panel = document.querySelector(".dms-assistant-panel");
    if (!menu || !panel) return { menu: Number.NaN, panel: Number.NaN, overflowing: true };
    const spills = [...menu.querySelectorAll("*")].some((node) => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX !== "visible");
    return { menu: menu.getBoundingClientRect().width, panel: panel.getBoundingClientRect().width, overflowing: spills || menu.scrollWidth > menu.clientWidth + 1 };
  });
  await tab.page.screenshot({ path: shot });
  await tab.page.keyboard.press("Escape");
  await tab.page.locator(OPEN_MENU).waitFor({ state: "detached" });
  return measures;
}

/** Journeys of the assistant panel at its narrowest. */
export const narrowPanelJourneys = [
  {
    id: "at-the-narrowest-panel-the-approval-buttons-stay-in-the-card-and-the-composer-menus-stay-in-the-panel",
    title: "with the chat panel at 360 px, the approval card keeps Refuser and the allow button together on a line with Proposer autre chose below, every label whole inside the card; at 720 px all three share a line; each composer menu is no wider than the panel nor than 420 px with its text wrapped, and no keyboard hint shows under the composer",
    entryPoint: "the chat panel's approval card and the composer's agent, scope and approval menus",
    frontend: "dev",
    async run(/** @type {Ctx} */ ctx) {
      const file = join(projectRoot(ctx), NOTE);
      const write = { id: "toolu_e2e_narrow_1", name: "Write", input: { file_path: file, content: "narrow\n" }, result: `File created successfully at: ${file}` };
      await withMockClaude(ctx, scriptedTurn({ calls: [write], reply: ["Done."], usage: { input: 10, output: 5 } }), async () => {
        await putSettings(ctx, "new chats ask first", { generationMode: "vibe", defaultModeClaude: "normal" });
        const tab = await openChat(ctx);
        await tab.page.setViewportSize({ width: 1700, height: 900 });
        await setPanelWidth(tab, MIN_PANEL_PX);
        await send(tab, "Add a narrow note");
        await ctx.verify("Claude asks to create the note", [tab.visible(ALLOW_EDIT, { timeoutMs: TURN_TIMEOUT_MS })], { critical: true });
        const narrow = await approvalLayout(tab);
        await tab.page.screenshot({ path: join(shotDir(ctx, "the approval card at 360 px"), "approval-360.png") });
        await setPanelWidth(tab, WIDE_PANEL_PX);
        const wide = await approvalLayout(tab);
        await tab.page.screenshot({ path: join(shotDir(ctx, "the approval card at 720 px"), "approval-720.png") });
        await ctx.verify("the approval card", [
          check("at 360 px no button leaves the card and every label is whole", narrow.overflowing.length === 0, narrow.overflowing.join(", ")),
          check("at 360 px the suggestion drops below Refuser", narrow.suggestBelow, JSON.stringify(narrow)),
          check("at 720 px all three buttons share a line", wide.onOneLine && wide.overflowing.length === 0, JSON.stringify(wide)),
        ]);
        await tab.click(ALLOW_EDIT);
        await setPanelWidth(tab, MIN_PANEL_PX);
        const hints = await tab.page.locator(".cb-composer kbd").count();
        await tab.page.screenshot({ path: join(shotDir(ctx, "the composer at 360 px"), "composer-360.png") });
        const menus = [];
        for (const [index, name] of ["agent", "scope", "approval mode"].entries()) {
          const measures = await openedMenu(tab, index, join(shotDir(ctx, `the ${name} menu at 360 px`), `menu-${index}-360.png`));
          menus.push(check(`the ${name} menu is no wider than the panel nor ${MENU_MAX_PX} px, its text wrapped`, measures.menu <= Math.min(measures.panel, MENU_MAX_PX) + 1 && !measures.overflowing, JSON.stringify(measures)));
        }
        await ctx.verify("the composer", [check("no keyboard hint shows under the composer", hints === 0, `${hints} hint rows`), ...menus]);
      });
    },
  },
];
