import { join } from "node:path";
import { projectRoot } from "../../seed.mjs";
import { openChat } from "../chat/panel.mjs";

/** @typedef {import("../../ai.mjs").Ctx} Ctx */
/** @typedef {import("../../ai.mjs").Tab} Tab */

/** Every ACP agent runs against the stub of `sidecar/tests/fixtures/mock-acp`: its transcripts stand in for the CLIs and their sign-ins. */
export const MOCK = { MOCK_ACP: "1" };
export const CLAUDE_FROM_THE_ENVIRONMENT = { ANTHROPIC_API_KEY: "sk-ant-verify-not-a-key", ANTHROPIC_AUTH_TOKEN: "", CLAUDE_CODE_OAUTH_TOKEN: "" };
export const NO_CREDENTIAL = { ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", CLAUDE_CODE_OAUTH_TOKEN: "", XDG_CONFIG_HOME: "" };
export const NOTES_FOLDER = "notes";
export const NOTE = `${NOTES_FOLDER}/acp-note.md`;
export const NOTE_TEXT = "Written over ACP.";
export const ASK_NOTE = `Create the file ${NOTE} in the project with this exact content and nothing else: ${NOTE_TEXT}`;

/**
 * The agents of the curated list, as the dashboard names them. `asks` is whether the agent's transcript asks the
 * owner before it writes: OpenCode's recorded turn asks nothing, as its default permissions allow edits.
 */
export const AGENTS = /** @type {const} */ ([
  { name: "gemini", label: "Gemini CLI", asks: true, signIn: "gemini", npmPackage: "@google/gemini-cli" },
  { name: "copilot", label: "GitHub Copilot CLI", asks: true, signIn: "copilot login", npmPackage: "@github/copilot" },
  { name: "opencode", label: "OpenCode", asks: false, signIn: "opencode auth login", npmPackage: "opencode-ai" },
]);

/**
 * @param {string} label The agent's label
 * @returns {{ role: string, name: RegExp }} Its radio button on the Settings page, which starts with the label
 */
export const agentRadio = (label) => ({ role: "radio", name: new RegExp(`^${label}`) });

/**
 * @param {Tab} tab A tab on the Settings page, whose connect block draws a card for every agent too
 * @param {string} label The agent's label
 * @returns {import("playwright-core").Locator} Its radio button in the Settings form, never its card in the connect block
 */
export const formRadio = (tab, label) =>
  tab.page
    .getByRole("radiogroup")
    .filter({ hasNot: tab.page.locator("[data-provider]") })
    .getByRole("radio", { name: new RegExp(`^${label}`) });

/** The connect block, which the Settings page draws above a form whose radios carry the same agent names. */
const CONNECT_BLOCK = { role: "region", name: "Connect the assistant" };

/**
 * @param {string} label The agent's label
 * @returns {{ role: string, name: RegExp, within: typeof CONNECT_BLOCK }} Its card in the connect block, whose name may end with a badge such as Not installed
 */
export const agentCard = (label) => ({ role: "radio", name: new RegExp(label), within: CONNECT_BLOCK });

/**
 * @param {string} name The button's name
 * @returns {{ role: string, name: string, within: typeof CONNECT_BLOCK }} The button of that name in the connect block
 */
export const blockButton = (name) => ({ role: "button", name, within: CONNECT_BLOCK });

/**
 * Opens the chat of an account that has not opened it yet in this run, so the panel starts on a new conversation of
 * the provider the settings name now.
 *
 * @param {Ctx} ctx The journey
 * @param {string} account The account's name in the journey
 * @returns {Promise<Tab>} The tab, with the panel open
 */
export function openNewChat(ctx, account) {
  ctx.addAccount(account, { ...ctx.state.accounts.admin });
  return openChat(ctx, account);
}

/** @param {Ctx} ctx @returns {string} The note's absolute path */
export const noteFile = (ctx) => join(projectRoot(ctx), NOTE);
