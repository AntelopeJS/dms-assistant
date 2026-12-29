import { environmentUp, GONE, signInHydrated } from "../guard.mjs";

/** @typedef {import("./builder.mjs").Ctx} Ctx */
/** @typedef {import("./builder.mjs").Tab} Tab */

const AUTH_ATTEMPTS = 10;
const AUTH_RETRY_MS = 2000;
const BACKEND_NOT_FOUND = /^\s*\{"message":"Not found"\}\s*$/;

/**
 * Opens the sign-in page until the dashboard serves it: right after the backend restarts, `/auth` can answer the
 * backend's raw `{"message":"Not found"}` for a moment, and the form never appears.
 *
 * @param {Tab} tab The tab
 * @returns {Promise<void>}
 */
async function openSignIn(tab) {
  for (let attempt = 0; attempt < AUTH_ATTEMPTS; attempt += 1) {
    await tab.goto("/auth");
    const body = await tab.page.locator("body").innerText({ timeout: 10_000 }).catch(() => "");
    if (!BACKEND_NOT_FOUND.test(body)) return;
    await tab.page.waitForTimeout(AUTH_RETRY_MS);
  }
}

/**
 * Makes a check that fails because the environment went away NOT VERIFIED: before a step with a failing check is
 * recorded, the backend and the dashboard are probed, and when one is gone the journey ends with an error and no
 * failing check.
 *
 * @template {{ run: (ctx: Ctx) => Promise<void> }} Journey
 * @param {Journey[]} journeys The journeys of a feature
 * @returns {Journey[]} The same journeys with the guard installed
 */
export function guarded(journeys) {
  return journeys.map((journey) => ({
    ...journey,
    async run(/** @type {Ctx} */ ctx) {
      const openTab = ctx.tab.bind(ctx);
      /** @type {Tab[]} */
      const tabs = [];
      ctx.tab = async (account, label) => {
        const tab = await openTab(account, label);
        tabs.push(tab);
        tab.signIn = (/** @type {string} */ who) => signInHydrated(ctx, tab, who, openSignIn);
        return tab;
      };
      const record = ctx.record.bind(ctx);
      ctx.record = (folder, checks, options) => {
        const failing = checks.filter((check) => !check.pass);
        if (failing.length > 0 && (failing.some((check) => GONE.test(`${check.name} ${check.detail}`)) || !environmentUp(ctx))) {
          throw new Error(`NOT VERIFIED: the environment went away (${failing[0]?.detail.slice(0, 200)})`);
        }
        return record(folder, checks, options);
      };
      const verify = ctx.verify.bind(ctx);
      ctx.verify = async (label, checks, options) => {
        const results = await Promise.all(checks.map((check) => Promise.resolve(check)));
        if (results.some((check) => !check.pass)) {
          if (!environmentUp(ctx)) throw new Error(`NOT VERIFIED: the environment went away before "${label}" could be judged`);
          await tabs.at(-1)?.snapshot(`${label}, failing state`).catch(() => undefined);
        }
        return verify(label, results, options);
      };
      await journey.run(ctx);
    },
  }));
}
