import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { guarded } from "../guard.mjs";
import { byRunner } from "../runner.mjs";
import { ai, check, freshSidecar, list, pageHas, parseJson, pick, same, sidecarLock, statusIs, text, withEnv } from "../ai.mjs";
import { projectRoot } from "../seed.mjs";
import { ALLOW_EDIT, openChat, send } from "./chat/panel.mjs";
import { putSettings } from "./settings/helpers.mjs";

/** @typedef {import("../ai.mjs").Ctx} Ctx */

/** @param {unknown} banner */
function authorizeUrl(banner) {
  const action = list(banner, "actions").find((entry) => text(entry, "target", "type") === "external");
  return new URL(text(action, "target", "url"));
}

/**
 * Runs a journey with the sidecar's sign-in folder under the run's own `HOME`: the sidecar stores it in
 * `$XDG_CONFIG_HOME/dms-assistant` when that variable is set, and a run only replaces `HOME`, so a host that sets it
 * (a GitHub runner does) would put the file, and read a sign-in, outside the run.
 *
 * @param {Ctx} ctx The journey
 * @param {() => Promise<void>} body What to do under that configuration
 * @returns {Promise<void>}
 */
function underRunHome(ctx, body) {
  return withEnv(ctx, { XDG_CONFIG_HOME: "" }, body);
}

/**
 * The ChatGPT sign-in a real Codex turn needs: the content of the auth file a sidecar stores, as the Codex acceptance
 * suite's workflow reads it from the `CODEX_ACCEPTANCE_AUTH` secret. A run without one leaves the journey that spends
 * the ChatGPT plan's usage out of the suite, as the acceptance suite is skipped without it.
 */
const SIGN_IN = parseJson(process.env.CODEX_ACCEPTANCE_AUTH ?? "") === undefined ? "" : (process.env.CODEX_ACCEPTANCE_AUTH ?? "");
const SIGN_IN_FILE = [".config", "dms-assistant", "chatgpt-auth.json"];
const CODEX_TURN_TIMEOUT_MS = 180_000;
const NOTES_FOLDER = "notes";
const NOTE = `${NOTES_FOLDER}/codex-note.md`;
const NOTE_TEXT = "Written by Codex in Accept edits.";
const ASK_NOTE = `Create the file ${NOTE} in the project with this exact content and nothing else: ${NOTE_TEXT} Edit files with your patch tool, run no command, and answer in one short sentence.`;

/**
 * Stores the sign-in where the run's sidecar reads it, under the run's own `HOME`.
 *
 * @param {Ctx} ctx The journey
 * @returns {string} The file
 */
function storeSignIn(ctx) {
  const file = join(ctx.state.home, ...SIGN_IN_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, SIGN_IN, { mode: 0o600 });
  return file;
}

/**
 * The journey of a Codex chat in Accept edits, with a real sign-in: the model edits a file of the project, which
 * Accept edits applies after the turn's checkpoint, with no request for the owner.
 *
 * @param {Ctx} ctx The journey
 * @returns {Promise<void>}
 */
async function acceptEditsOnCodex(ctx) {
  const notes = join(projectRoot(ctx), NOTES_FOLDER);
  await underRunHome(ctx, async () => {
    const signIn = storeSignIn(ctx);
    try {
      await freshSidecar(ctx);
      const settings = await ai(ctx, "settings", "GET", "/settings");
      await ctx.verify("the sign-in is good", [same("Codex is available", pick(settings.body, "providers", "codex", "available"), true)], { critical: true });
      await putSettings(ctx, "new chats run Codex in Code mode and accept edits", { provider: "codex", generationMode: "vibe", defaultModeCodex: "acceptEdits" });
      rmSync(notes, { recursive: true, force: true });
      const tab = await openChat(ctx);
      await send(tab, ASK_NOTE);
      const applied = await tab.shows(/Change applied · #1/i, { timeoutMs: CODEX_TURN_TIMEOUT_MS });
      const file = join(projectRoot(ctx), NOTE);
      const changes = await ai(ctx, "change sets", "GET", "/changes");
      const [set] = list(changes.body, "results");
      await ctx.verify("the turn's change set", [
        applied,
        tab.count(ALLOW_EDIT, 0),
        pageHas(tab, "the card counts the file the turn changed", /1 file changed/),
        pageHas(tab, "the card lists the new file", /notes\/codex-note\.md\s*new \+1/i),
        same("the file holds what Codex was asked to write", existsSync(file) ? readFileSync(file, "utf8").trim() : "absent", NOTE_TEXT),
        same("the set lists the file", list(set, "files").map((entry) => text(entry, "path")), [NOTE]),
        same("no request was made of the owner", pick(set, "approvalsNeeded"), 0),
      ]);
    } finally {
      rmSync(signIn, { force: true });
      rmSync(notes, { recursive: true, force: true });
    }
  });
}

const SIGNED_IN_JOURNEYS = SIGN_IN === "" ? [] : [
  {
    id: "a-codex-chat-in-accept-edits-applies-its-edit-without-asking",
    title: "with a ChatGPT sign-in, a Codex chat in Accept edits is asked to create a file of the project: no permission request reaches the owner, the file holds the text and the change-set card of the turn lists it",
    entryPoint: "the chat panel's composer on Codex in Accept edits, the change-set card, /ai/changes",
    frontend: /** @type {const} */ ("dev"),
    run: acceptEditsOnCodex,
  },
];

export const { journeys, integrationJourneys } = byRunner(
  guarded([
  {
    id: "signed-out-the-banner-offers-the-sign-in-and-the-paste",
    title: "signed out, the Settings banner offers Sign in with ChatGPT toward OpenAI with this sidecar as the return address, and Paste the return address; a new sidecar makes a new attempt",
    entryPoint: "GET /ai/codex/account/banner, /modules/ai/settings",
    run: (/** @type {Ctx} */ ctx) => underRunHome(ctx, async () => {
      await freshSidecar(ctx);
      const lock = sidecarLock(ctx);
      const banner = await ai(ctx, "banner", "GET", "/codex/account/banner");
      const url = authorizeUrl(banner.body);
      const paste = list(banner.body, "actions").find((entry) => pick(entry, "confirm") !== undefined);
      await ctx.verify("the banner", [
        same("an information banner", text(banner.body, "tone"), "info"),
        same("it sends the browser to OpenAI", [url.origin, url.pathname], ["https://auth.openai.com", "/api/accounts/authorize"]),
        same("in a new tab", pick(list(banner.body, "actions")[0], "target", "newTab"), true),
        same("the return address is this sidecar's callback on loopback", url.searchParams.get("redirect_uri"), `http://127.0.0.1:${lock?.port}/auth/chatgpt/callback`),
        same("a code flow with a challenge", [url.searchParams.get("response_type"), url.searchParams.get("code_challenge_method")], ["code", "S256"]),
        check("with a secret state", (url.searchParams.get("state") ?? "").length >= 16, url.searchParams.get("state")),
        same("it asks no API key scope", url.searchParams.get("scope")?.includes("api.") ?? false, false),
        same("the paste action asks for the whole address", [pick(paste, "confirm", "fields") !== undefined, text(list(pick(paste, "confirm", "fields"))[0], "id")], [true, "url"]),
      ]);
      await ai(ctx, "restart", "POST", "/sidecar/restart");
      await statusIs(ctx, (status) => text(status, "status") === "ready", 60_000);
      const again = authorizeUrl((await ai(ctx, "banner after a restart", "GET", "/codex/account/banner")).body);
      await ctx.verify("another sidecar", [check("a new state", again.searchParams.get("state") !== url.searchParams.get("state"), again.searchParams.get("state")), check("a new challenge", again.searchParams.get("code_challenge") !== url.searchParams.get("code_challenge"), "")]);
      const tab = await ctx.tab();
      await tab.signIn("admin");
      await tab.goto("/modules/ai/settings");
      await ctx.verify("the page", [
        pageHas(tab, "the title", /Run Codex on your ChatGPT plan/),
        tab.visible({ role: "button", name: "Sign in with ChatGPT" }),
        tab.visible({ role: "button", name: "Paste the return address" }),
        pageHas(tab, "no email shown", /Codex runs on the ChatGPT plan of/, false),
      ]);
    }),
  },
  {
    id: "a-pasted-address-is-checked-before-anything-is-stored",
    integration: true,
    title: "a pasted return address that is not the sidecar's callback, has no code, or carries a state the sidecar did not issue is refused with the reason, and the account stays signed out",
    entryPoint: "POST /ai/codex/callback, POST /ai/codex/logout",
    run: (/** @type {Ctx} */ ctx) => underRunHome(ctx, async () => {
      await freshSidecar(ctx);
      const lock = sidecarLock(ctx);
      const attempts = [
        ["not an address", "garbage"],
        ["an address elsewhere", "https://example.org/auth/chatgpt/callback?code=abc&state=x"],
        ["the callback without a code", `http://127.0.0.1:${lock?.port}/auth/chatgpt/callback?state=x`],
        ["a state nobody issued", `http://127.0.0.1:${lock?.port}/auth/chatgpt/callback?code=abc&state=not-issued`],
        ["an error from OpenAI", `http://127.0.0.1:${lock?.port}/auth/chatgpt/callback?error=access_denied`],
      ];
      const results = [];
      for (const [label, url] of attempts) {
        const answer = await ai(ctx, `paste ${label}`, "POST", "/codex/callback", { body: { url } });
        results.push([label, answer.status, text(answer.body, "message")]);
      }
      await ctx.verify("every bad address", [
        same("is refused 4xx", results.filter(([, status]) => status === null || status < 400 || status >= 500), []),
        same("with a message", results.filter(([, , message]) => message === ""), []),
        same("the first says what to paste", results[0][2], "Paste the whole address of the page OpenAI sent you to, starting with http://127.0.0.1."),
      ]);
      const authFile = `${ctx.state.home}/.config/dms-assistant/chatgpt-auth.json`;
      const banner = await ai(ctx, "banner", "GET", "/codex/account/banner");
      const logout = await ai(ctx, "sign out while signed out", "POST", "/codex/logout");
      const settings = await ai(ctx, "settings", "GET", "/settings");
      await ctx.verify("still signed out", [
        same("the banner offers the sign-in", text(banner.body, "title"), "$dms_assistant.settings.chatgpt.signed_out.title"),
        same("signing out answers revoked", [logout.status, pick(logout.body, "isRevoked")], [200, true]),
        same("Codex stays unavailable", pick(settings.body, "providers", "codex", "available"), false),
        same("the sign-in file holds the host identity and no token", existsSync(authFile) ? Object.keys(parseJson(readFileSync(authFile, "utf8")) ?? {}).sort() : [], ["hostId", "savedAt"]),
        same("and is readable by its owner only (mode 0600)", existsSync(authFile) ? (statSync(authFile).mode & 0o777).toString(8) : "missing", "600"),
      ]);
    }),
  },
  ...SIGNED_IN_JOURNEYS,
  ]),
);

/** The user-facing files these journeys cover, as globs relative to the repository root. */
export const covers = [
  "src/routes/codex-account.ts",
  "sidecar/src/providers/codex/**",
  "sidecar/src/providers/child-process.ts",
  "sidecar/src/providers/event-stream.ts",
  "sidecar/src/providers/live-sessions.ts",
  "sidecar/src/providers/stop.ts",
  "sidecar/src/constants/chatgpt.ts",
  "sidecar/src/constants/codex.ts",
  "sidecar/src/constants/platform.ts",
];
