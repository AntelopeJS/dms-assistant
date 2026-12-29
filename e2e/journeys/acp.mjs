import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { guarded } from "../guard.mjs";
import { byRunner } from "../runner.mjs";
import { ai, check, freshSidecar, list, pageHas, pick, same, text, until, withEnv } from "../ai.mjs";
import { projectRoot } from "../seed.mjs";
import { ALLOW_EDIT, TURN_TIMEOUT_MS, openChat, send } from "./chat/panel.mjs";
import { putSettings } from "./settings/helpers.mjs";
import { AGENTS, ASK_NOTE, CLAUDE_FROM_THE_ENVIRONMENT, MOCK, NO_CREDENTIAL, NOTE, NOTES_FOLDER, NOTE_TEXT, agentCard, agentRadio, blockButton, formRadio, noteFile, openNewChat } from "./acp/agents.mjs";

/** @typedef {import("../ai.mjs").Ctx} Ctx */
/** @typedef {import("../ai.mjs").Tab} Tab */


/**
 * One turn on an ACP agent: the owner asks for the note in a new chat, allows the edit when the agent asks, and the
 * turn ends with one change set the owner undoes from its card.
 *
 * @param {Ctx} ctx The journey
 * @param {(typeof AGENTS)[number]} agent The agent
 * @returns {Promise<void>}
 */
async function turnOnAgent(ctx, agent) {
  const folder = join(projectRoot(ctx), NOTES_FOLDER);
  rmSync(folder, { recursive: true, force: true });
  try {
    await withEnv(ctx, MOCK, async () => {
      await freshSidecar(ctx);
      await putSettings(ctx, `new chats run ${agent.label}`, { provider: agent.name });
      const tab = await openChat(ctx);
      await send(tab, ASK_NOTE);
      if (agent.asks) {
        await ctx.verify(`${agent.label} asks before it writes`, [tab.visible(ALLOW_EDIT, { timeoutMs: TURN_TIMEOUT_MS }), pageHas(tab, "the request names the file", /notes\/acp-note\.md/)], { critical: true });
        await tab.click(ALLOW_EDIT);
      }
      const applied = await tab.shows(/Change applied · #1/i, { timeoutMs: TURN_TIMEOUT_MS });
      const file = noteFile(ctx);
      const changes = await ai(ctx, "change sets", "GET", "/changes");
      const sets = list(changes.body, "results");
      await ctx.verify(`the turn on ${agent.label} is one change set`, [
        applied,
        ...(agent.asks ? [] : [tab.count(ALLOW_EDIT, 0)]),
        pageHas(tab, "the card counts the file the turn changed", /1 file changed/),
        pageHas(tab, "the card lists the new file", /notes\/acp-note\.md\s*new \+1/i),
        same("the file holds the text", existsSync(file) ? readFileSync(file, "utf8").trim() : "absent", NOTE_TEXT),
        same("one set", sets.length, 1),
        same("the set lists the file", list(sets[0], "files").map((entry) => text(entry, "path")), [NOTE]),
        same("the owner was asked as often as the agent asked", pick(sets[0], "approvalsNeeded"), agent.asks ? 1 : 0),
      ]);
      await tab.click({ role: "button", name: "Undo", exact: true });
      const removed = await until(() => !existsSync(file), { timeoutMs: 30_000 });
      const after = list((await ai(ctx, "change sets after Undo", "GET", "/changes")).body, "results");
      await ctx.verify("Undo on the card", [
        check("the note left the project", removed, existsSync(file) ? readFileSync(file, "utf8") : "absent"),
        tab.shows(/Undone · checkpoint 1 restored/i, { timeoutMs: 30_000 }),
        tab.visible({ role: "button", name: "Redo", exact: true }),
        same("the set reads undone", after.map((set) => text(set, "state")), ["undone"]),
      ]);
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const TURN_JOURNEYS = AGENTS.map((agent) => ({
  id: `a-${agent.name}-turn-edits-a-file-as-one-undoable-change-set`,
  title: `with ${agent.label} as the coding agent (a stub replays its transcript), the owner asks the chat for a note${agent.asks ? " and allows the edit it asks for" : ", which it writes without asking"}: the change-set card reads applied with the one file, GET /ai/changes lists one set with ${agent.asks ? "one approval" : "no approval"}, and Undo on the card removes the file`,
  entryPoint: "the chat panel on a Settings coding agent, the change-set card, GET /ai/changes",
  frontend: /** @type {const} */ ("dev"),
  run: (/** @type {Ctx} */ ctx) => turnOnAgent(ctx, agent),
}));

/**
 * The menu items a button of the composer opens, by their accessible names.
 *
 * @param {Tab} tab The tab, with the panel open
 * @param {RegExp} button The button's name
 * @param {RegExp} [ready] Text the open menu shows once the panel's stream has sent the settings, which it reads on
 *   opening: before that, the composer draws the menus of its default settings
 * @returns {Promise<string[]>} The names of the checkbox items
 */
async function menuItems(tab, button, ready) {
  await tab.click({ role: "button", name: button });
  await tab.page.getByRole("menuitemcheckbox").first().waitFor({ timeout: 15_000 }).catch(() => undefined);
  if (ready) await tab.page.getByRole("menu").getByText(ready).first().waitFor({ timeout: 30_000 }).catch(() => undefined);
  const names = await tab.page.getByRole("menuitemcheckbox").evaluateAll((items) => items.map((item) => (item.textContent ?? "").replace(/\s+/g, " ").trim()));
  await tab.page.keyboard.press("Escape");
  return names;
}

/** @param {string[]} items @param {string} name @returns {boolean} Whether an item starts with the name */
const offers = (items, name) => items.some((item) => item.startsWith(name));

/** The composer's two menus on an ACP agent and on Claude Code. */
async function menusOnAgents(/** @type {Ctx} */ ctx) {
  const [agent] = AGENTS;
  await withEnv(ctx, { ...MOCK, ...CLAUDE_FROM_THE_ENVIRONMENT }, async () => {
    await freshSidecar(ctx);
    await putSettings(ctx, `new chats run ${agent.label}`, { provider: agent.name });
    const acp = await openChat(ctx);
    const scopes = await menuItems(acp, /^Code mode/, /writes files itself/);
    const modes = await menuItems(acp, /^Ask first/);
    await acp.click({ role: "button", name: /^Code mode/ });
    await ctx.verify(`the menus on ${agent.label}`, [
      same("the scope menu offers Code mode only", [offers(scopes, "MCP mode"), offers(scopes, "Code mode")], [false, true]),
      same("the mode menu offers three modes and no Plan only", [offers(modes, "Plan only"), ["Ask first", "Auto review", "Accept edits"].map((name) => offers(modes, name))], [false, [true, true, true]]),
      pageHas(acp, "the scope menu says why, naming the agent", /Gemini CLI writes files itself, so the chat can neither keep it to the builder nor stop its writes\./i),
    ]);
    await acp.page.keyboard.press("Escape");
    await acp.click({ role: "button", name: /^Ask first/ });
    await ctx.verify(`the mode menu on ${agent.label}`, [pageHas(acp, "says why, naming the agent", /Gemini CLI writes files itself[\s\S]*Each turn's edits land as one change set you can undo\./i)]);
    await acp.page.keyboard.press("Escape");
    await putSettings(ctx, "new chats run Claude Code", { provider: "claude" });
    const claude = await openNewChat(ctx, "admin-claude");
    const claudeScopes = await menuItems(claude, /^(Safe|Code) mode/);
    const claudeModes = await menuItems(claude, /^(Ask first|Auto review|Accept edits)/);
    await claude.click({ role: "button", name: /^(Safe|Code) mode/ });
    await ctx.verify("the menus on Claude Code", [
      same("the scope menu offers MCP mode and Code mode", [offers(claudeScopes, "MCP mode"), offers(claudeScopes, "Code mode")], [true, true]),
      same("the mode menu offers Plan only", offers(claudeModes, "Plan only"), true),
      pageHas(claude, "no second-tier line", /writes files itself/i, false),
    ]);
  });
}

/**
 * The connect block's AI step on the Settings page, with Claude Code and Codex signed out, which the connect link
 * opens on, with the checks the stub's sign-in states give: Gemini signed out, Copilot not installed.
 *
 * @param {Ctx} ctx The journey
 * @returns {Promise<void>}
 */
async function onboardingStates(ctx) {
  await withEnv(ctx, { ...MOCK, ...NO_CREDENTIAL, MOCK_ACP_SIGNED_OUT: "gemini", MOCK_ACP_MISSING: "copilot" }, async () => {
    await freshSidecar(ctx);
    const tab = await ctx.tab();
    await tab.signIn("admin");
    await tab.goto("/home?assistant=connect");
    await ctx.verify("the AI step lists the agents of the curated list", [
      tab.visible({ role: "heading", name: "Which AI do you use?" }, { timeoutMs: 90_000 }),
      tab.visible(agentCard("Gemini CLI")),
      tab.visible(agentCard("OpenCode")),
      pageHas(tab, "Copilot's card reads not installed", /GitHub Copilot CLI\s*Not installed/),
    ], { critical: true });
    await tab.click(agentCard("GitHub Copilot CLI"));
    await tab.click(blockButton("Continue"));
    await ctx.verify("Copilot's sign-in view is an install notice", [
      tab.visible({ role: "heading", name: "Sign in to GitHub Copilot CLI" }, { timeoutMs: 30_000 }),
      pageHas(tab, "it names the package", /GitHub Copilot CLI is not installed on this machine\. Install the npm package @github\/copilot, then check again\./),
      pageHas(tab, "it says what second tier means", /second-tier agent: it has no MCP mode and no Plan mode/),
    ]);
    await tab.click(blockButton("Check again"));
    await ctx.verify("Check again finds it still missing", [pageHas(tab, "the notice", /GitHub Copilot CLI is still not installed on this machine\./)]);
    await tab.click(blockButton("Back"));
    await tab.click(agentCard("Gemini CLI"));
    await tab.click(blockButton("Continue"));
    await ctx.verify("Gemini's sign-in view says what to run", [
      tab.visible({ role: "heading", name: "Sign in to Gemini CLI" }, { timeoutMs: 30_000 }),
      pageHas(tab, "the command", /Run `gemini` in a terminal and sign in\./),
    ]);
    await tab.click(blockButton("Check again"));
    await ctx.verify("Check again finds it signed out", [pageHas(tab, "the notice", /Gemini CLI is not signed in yet\. Finish signing in in the terminal, then check again\./)]);
  });
}

/**
 * A chat on a signed-out agent: the first turn fails in the chat with the sign-in reason and writes nothing, the
 * open chat then reads the agent as unable to run, and so does a chat opened afterwards, with no fallback.
 */
async function signedOutChat(/** @type {Ctx} */ ctx) {
  await withEnv(ctx, { ...MOCK, MOCK_ACP_SIGNED_OUT: "gemini" }, async () => {
    await freshSidecar(ctx);
    await putSettings(ctx, "new chats run Gemini CLI", { provider: "gemini" });
    const tab = await openChat(ctx);
    await send(tab, ASK_NOTE);
    const file = noteFile(ctx);
    const stopped = await tab.shows(/The turn stopped\./, { timeoutMs: TURN_TIMEOUT_MS });
    await ctx.verify("the turn stops with the command to sign in", [
      stopped,
      pageHas(tab, "the reason names the agent and the command", /Run `gemini` in a terminal to sign in to Gemini CLI, then check again\./),
      same("nothing was written", existsSync(file), false),
    ]);
    await ctx.verify("the open chat greys the agent out at once", [tab.shows(/Gemini CLI can't run\./, { timeoutMs: 10_000 })]);
    const settings = await ai(ctx, "settings", "GET", "/settings");
    await ctx.verify("the settings agree", [same("Gemini CLI is unavailable, signed out", [pick(settings.body, "providers", "gemini", "available"), pick(settings.body, "providers", "gemini", "code")], [false, "acp_not_signed_in"])]);
    const reopened = await openNewChat(ctx, "admin-again");
    await ctx.verify("a chat opened afterwards names the agent that cannot run", [
      pageHas(reopened, "the notice", /Gemini CLI can't run\./),
      pageHas(reopened, "the command", /Run `gemini` in a terminal to sign in to Gemini CLI, then send your message again\./),
      pageHas(reopened, "no fallback", /Your messages are not sent to any other agent\./),
    ]);
  });
}

/** The Settings page's Coding agent choices with the stub's CLIs, one of them missing. */
async function settingsChoices(/** @type {Ctx} */ ctx) {
  await withEnv(ctx, { ...MOCK, MOCK_ACP_MISSING: "copilot" }, async () => {
    await freshSidecar(ctx);
    const tab = await ctx.tab();
    await tab.signIn("admin");
    await tab.goto("/modules/ai/settings");
    await ctx.verify("the Coding agent choices", [
      tab.shows(/Coding agent/, { timeoutMs: 30_000 }),
      tab.visible(agentRadio("Claude Code")),
      tab.visible(agentRadio("Gemini CLI")),
      tab.visible(agentRadio("OpenCode")),
      check("Gemini CLI's radio is enabled", await formRadio(tab, "Gemini CLI").isEnabled(), "disabled"),
      check("OpenCode's radio is enabled", await formRadio(tab, "OpenCode").isEnabled(), "disabled"),
      pageHas(tab, "the agents follow Claude Code and Codex, with the second-tier line", /Claude Code[\s\S]*Codex[\s\S]*Gemini CLI\s*Second tier: no MCP mode and no Plan mode[\s\S]*GitHub Copilot CLI[\s\S]*OpenCode\s*Second tier/),
      pageHas(tab, "Copilot says what to install", /GitHub Copilot CLI\s*Install @github\/copilot to enable GitHub Copilot CLI\./),
      pageHas(tab, "the default mode of the second tier", /Default mode on Gemini CLI, GitHub Copilot CLI, OpenCode/),
    ]);
    await ctx.verify("Copilot cannot be chosen", [check("its radio is disabled", await formRadio(tab, "GitHub Copilot CLI").isDisabled(), "enabled")]);
  });
}

/** The sidecar's provider statuses, the onboarding state and its sign-in check, with no tab. */
async function statesOverTheApi(/** @type {Ctx} */ ctx) {
  await withEnv(ctx, { ...MOCK, ...NO_CREDENTIAL, MOCK_ACP_SIGNED_OUT: "gemini", MOCK_ACP_MISSING: "copilot" }, async () => {
    await freshSidecar(ctx);
    const before = await ai(ctx, "onboarding before any check", "GET", "/onboarding");
    const settings = await ai(ctx, "settings", "GET", "/settings");
    const providers = pick(settings.body, "providers");
    await ctx.verify("before anybody checks", [
      same("the providers, in the order the pages list them", Object.keys(providers ?? {}), ["claude", "codex", "gemini", "copilot", "opencode"]),
      same("the tiers", AGENTS.map((agent) => pick(providers, agent.name, "tier")), ["acp", "acp", "acp"]),
      same("the labels", AGENTS.map((agent) => pick(providers, agent.name, "label")), AGENTS.map((agent) => agent.label)),
      same("Gemini is unchecked, so it is offered", [pick(providers, "gemini", "available"), pick(before.body, "logins", "gemini")], [true, { status: "unchecked" }]),
      same("OpenCode is offered", pick(providers, "opencode", "available"), true),
      same("Copilot is not installed, with the package to install", [pick(providers, "copilot", "available"), pick(providers, "copilot", "code"), pick(providers, "copilot", "npmPackage"), pick(providers, "copilot", "reason")], [false, "acp_cli_missing", "@github/copilot", "Install @github/copilot to enable GitHub Copilot CLI."]),
      same("the onboarding lists the same statuses", pick(before.body, "providers", "copilot", "code"), "acp_cli_missing"),
    ]);
    const gemini = await ai(ctx, "check Gemini", "POST", "/onboarding/acp-check", { body: { provider: "gemini" } });
    const opencode = await ai(ctx, "check OpenCode", "POST", "/onboarding/acp-check", { body: { provider: "opencode" } });
    const after = await ai(ctx, "settings after the checks", "GET", "/settings");
    await ctx.verify("after the checks", [
      same("Gemini reads signed out", [gemini.status, pick(gemini.body, "logins", "gemini")], [200, { status: "signed-out" }]),
      same("with the sign-in reason and its command", [pick(after.body, "providers", "gemini", "available"), pick(after.body, "providers", "gemini", "code"), pick(after.body, "providers", "gemini", "signInCommand"), pick(after.body, "providers", "gemini", "reason")], [false, "acp_not_signed_in", "gemini", "Run `gemini` in a terminal to sign in to Gemini CLI, then check again."]),
      same("OpenCode reads signed in through its CLI", [opencode.status, pick(opencode.body, "logins", "opencode")], [200, { status: "signed-in", source: "agent-cli" }]),
    ]);
    const claude = await ai(ctx, "check Claude Code", "POST", "/onboarding/acp-check", { body: { provider: "claude" } });
    const unknown = await ai(ctx, "check an unknown agent", "POST", "/onboarding/acp-check", { body: { provider: "nobody" } });
    const chosen = await ai(ctx, "choose a signed-out agent", "POST", "/onboarding/provider", { body: { provider: "gemini" } });
    await ctx.verify("a check names an ACP agent", [
      same("Claude Code is refused", claude.status, 400),
      same("so is an agent nobody lists", unknown.status, 400),
      same("choosing a signed-out agent is saved, as for Codex", [chosen.status, pick(chosen.body, "provider")], [200, "gemini"]),
    ]);
  });
}

export const { journeys, integrationJourneys } = byRunner(
  guarded([
  ...TURN_JOURNEYS,
  {
    id: "the-composer-offers-no-safe-mode-and-no-plan-on-an-acp-agent",
    title: "on an ACP agent the composer's scope menu offers Code mode and no MCP mode, its mode menu offers Ask first, Auto review and Accept edits and no Plan only, and both say why, naming the agent; on Claude Code both are offered",
    entryPoint: "the chat panel's scope and approval mode menus",
    frontend: "dev",
    run: menusOnAgents,
  },
  {
    id: "a-chat-on-a-signed-out-agent-names-the-sign-in-command",
    title: "with Gemini CLI signed out, a chat on it fails its first turn with the notice that names Gemini CLI and the command to run in a terminal, sends nothing to another agent and writes nothing",
    entryPoint: "the chat panel's provider notice, GET /ai/settings",
    frontend: "dev",
    run: signedOutChat,
  },
  {
    id: "the-onboarding-reads-an-acp-agents-install-and-sign-in-state",
    title: "in the connect block's AI step, Copilot's card reads Not installed and its view is an install notice naming the package, Gemini's view says to run gemini in a terminal, and Check again keeps each of them where it is",
    entryPoint: "?assistant=connect, the Settings page's connect block (AI step and sign-in view), POST /ai/onboarding/acp-check",
    frontend: "dev",
    run: onboardingStates,
  },
  {
    id: "the-settings-page-lists-the-acp-agents-and-disables-a-missing-one",
    tag: "@smoke",
    title: "the Settings page's Coding agent lists Gemini CLI, GitHub Copilot CLI and OpenCode after Claude Code and Codex, each with the second-tier line and the default mode they share; with Copilot not installed, its choice is disabled and says to install @github/copilot",
    entryPoint: "/modules/ai/settings",
    run: settingsChoices,
  },
  {
    id: "the-sidecar-reports-each-acp-agent-and-checks-its-sign-in",
    integration: true,
    title: "the sidecar lists Claude Code, Codex and the ACP agents in order with their tier and label, reports a missing CLI with the package to install, an unchecked agent as offered, a signed-out one with its sign-in command after the owner's check, and refuses to check Claude Code or an agent nobody lists",
    entryPoint: "GET /ai/settings, GET /ai/onboarding, POST /ai/onboarding/acp-check, POST /ai/onboarding/provider",
    run: statesOverTheApi,
  },
  ]),
);

/** The user-facing files these journeys cover, as globs relative to the repository root. */
export const covers = [
  "sidecar/src/providers/acp/**",
  "sidecar/src/providers/json-rpc.ts",
  "sidecar/src/providers/child-process.ts",
  "sidecar/src/providers/event-stream.ts",
  "sidecar/src/providers/live-sessions.ts",
  "sidecar/src/providers/stop.ts",
  "sidecar/src/state/keyed-record.ts",
  "sidecar/src/state/machine-config-dir.ts",
  "sidecar/src/constants/acp.ts",
  "sidecar/src/constants/acp-agents.ts",
  "frontend-vue/app/views/onboarding/OnboardingAcp.vue",
  "frontend-vue/app/chat/components/ProviderNotice.vue",
  "src/pages/settings/availability.ts",
];
