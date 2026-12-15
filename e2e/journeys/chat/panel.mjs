import { warmUp } from "../../dev-dashboard.mjs";

/**
 * @typedef {import("../../ai.mjs").Ctx} Ctx
 * @typedef {import("../../ai.mjs").Tab} Tab
 */

export const LAUNCHER = "Assistant (Ctrl+Shift+K)";
export const COMPOSER = { role: "textbox", name: "Message the assistant", exact: true };
export const TURN_TIMEOUT_MS = 60_000;
export const ALLOW_EDIT = { role: "button", name: "Allow edit" };

/**
 * Signs the owner in on the development dashboard and shows its home page, with the chat panel closed.
 *
 * @param {Ctx} ctx The journey
 * @param {string} [account] The account of the journey, `admin` by default
 * @returns {Promise<Tab>} The tab, on the home page
 */
export async function openDashboard(ctx, account = "admin") {
  const tab = await ctx.tab(account);
  await tab.signIn(account);
  await warmUp(ctx, tab, "/home");
  await tab.goto("/home");
  return tab;
}

/**
 * Signs the owner in on the development dashboard's home page and opens the chat panel from the header launcher.
 *
 * @param {Ctx} ctx The journey
 * @param {string} [account] The account of the journey, `admin` by default; another account has a browser of its own, so its panel opens on a new chat
 * @returns {Promise<Tab>} The tab, with the panel open
 */
export async function openChat(ctx, account = "admin") {
  const tab = await openDashboard(ctx, account);
  await tab.click({ role: "button", name: LAUNCHER, exact: true });
  await ctx.verify("the launcher opens the chat panel", [tab.visible(COMPOSER, { timeoutMs: 30_000 })], { critical: true });
  return tab;
}

/**
 * Sends a message from the panel's composer.
 *
 * @param {Tab} tab The tab, with the panel open
 * @param {string} message What the owner asks
 * @returns {Promise<void>}
 */
export async function send(tab, message) {
  await tab.fill(COMPOSER, message);
  await tab.press("Enter", COMPOSER);
}
