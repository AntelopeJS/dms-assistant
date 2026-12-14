import { pause } from "./ai.mjs";

/** @typedef {import("./ai.mjs").Ctx} Ctx */
/** @typedef {import("./ai.mjs").Tab} Tab */

const WARM_UP_ATTEMPTS = 5;

/**
 * Loads a page of the development dashboard until it answers, without recording a step: the first load of a page
 * makes the dev server bundle what it imports, and it resets the connection while it does.
 *
 * @param {Ctx} ctx The journey
 * @param {Tab} tab A signed-in tab
 * @param {string} path The page
 * @returns {Promise<void>}
 */
export async function warmUp(ctx, tab, path) {
  for (let attempt = 0; attempt < WARM_UP_ATTEMPTS; attempt += 1) {
    const loaded = await tab.page.goto(`${ctx.state.webUrl}${path}`, { waitUntil: "load", timeout: 60_000 }).then(
      () => true,
      () => false,
    );
    if (loaded) return;
    await pause(2000);
  }
}
