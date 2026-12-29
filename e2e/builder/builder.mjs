import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { member as createMember, OWNER_UI_HEADERS, pick } from "../ai.mjs";

/**
 * @typedef {import("@antelopejs/dms/e2e").Ctx} Ctx
 * @typedef {import("@antelopejs/dms/e2e").Tab} Tab
 * @typedef {{ status: number | null, body: unknown, error: string | null, folder?: string }} Answer
 * @typedef {Record<string, unknown>} Row
 * @typedef {{ name: string, pass: boolean, detail: string }} Check
 */

/** The prefix of the module's HTTP API, which the DMS new-mockup page's database connect flow calls. */
export const BUILDER = "/api/builder";

/** The verification playground's trusted backend calls (`playground/src/fixture.ts`). */
const FIXTURE = "/verify-builder";

/** The page the playground serves as its homepage, and its address. */
export const BOARD = "/shop/board";

/**
 * The items of an array field of a JSON answer, whatever they are.
 *
 * @param {unknown} value The answer
 * @param {...string} path The field names, outermost first
 * @returns {unknown[]} The array, empty when the field is not an array
 */
export function items(value, ...path) {
  const found = pick(value, ...path);
  return Array.isArray(found) ? found : [];
}

/**
 * A call to the module's HTTP API as the owner (or another account).
 *
 * @param {Ctx} ctx The journey
 * @param {string} label What the call does
 * @param {string} method The HTTP method
 * @param {string} path The path under `/api/builder`, with its query
 * @param {{ body?: unknown, as?: string }} [options] The JSON body, and the account (`admin` by default, `anon` for nobody)
 * @returns {Promise<Answer>} The answer
 */
export function builder(ctx, label, method, path, options = {}) {
  if (method !== "POST") return ctx.api(label, { method, path: `${BUILDER}${path}`, body: options.body, as: options.as });
  return fromOwnerUi(ctx, label, `${BUILDER}${path}`, options);
}

/**
 * A POST as the assistant's own UI sends it: the account's session token and `OWNER_UI_HEADERS`. The
 * request and the answer are kept in the step's folder as `ctx.api` keeps them.
 *
 * @param {Ctx} ctx The journey
 * @param {string} label What the call does
 * @param {string} path The path, with its query
 * @param {{ body?: unknown, as?: string, marker?: boolean }} options The JSON body, the account (`admin` by default, `anon` for nobody), and whether to send the marker (`true` by default)
 * @returns {Promise<Answer>} The answer
 */
export async function fromOwnerUi(ctx, label, path, options) {
  const as = options.as ?? "admin";
  if (as !== "anon" && !ctx.state.tokens?.[as]) await ctx.api(`sign ${as} in`, { method: "GET", path: `${BUILDER}/database/reload`, as });
  const token = as === "anon" ? undefined : ctx.state.tokens?.[as];
  const folder = ctx.step(`api ${label}`);
  /** @type {Record<string, string>} */
  const headers = { accept: "application/json" };
  if (options.marker !== false) Object.assign(headers, OWNER_UI_HEADERS);
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  const url = `${ctx.state.apiUrl}${path}`;
  writeFileSync(join(folder, "request.json"), `${JSON.stringify({ method: "POST", url, authenticated: Boolean(token), ownerUi: options.marker !== false, body: options.body ?? null }, null, 2)}\n`);
  /** @type {Answer} */
  let answer;
  try {
    const response = await fetch(url, { method: "POST", headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
    const bodyText = await response.text();
    answer = { status: response.status, body: parseJsonOrText(bodyText), error: null, folder };
  } catch (error) {
    answer = { status: null, body: null, error: String(error), folder };
  }
  writeFileSync(join(folder, "response.json"), `${JSON.stringify({ status: answer.status, body: answer.body, error: answer.error }, null, 2)}\n`);
  return answer;
}

/**
 * @param {string} raw A response body or tool text content
 * @returns {unknown} Its JSON, or the text when it is not JSON
 */
export function parseJsonOrText(raw) {
  try {
    /** @type {unknown} */
    const parsed = JSON.parse(raw);
    return parsed;
  } catch {
    return raw;
  }
}

/**
 * @param {Ctx} ctx The journey
 * @param {...string} parts A path under the project the module edits (the run's copy of the playground)
 * @returns {string} The absolute path
 */
export function projectPath(ctx, ...parts) {
  return join(ctx.state.runPlayground ?? ctx.state.playground, ...parts);
}

/**
 * Reads a file of the project the module edits, keeping a copy in the step's evidence.
 *
 * @param {Ctx} ctx The journey
 * @param {string} label What is read
 * @param {string} relative The path under the project root
 * @returns {{ text: string, exists: boolean, folder: string }} The file's text, empty when it is missing
 */
export function readProject(ctx, label, relative) {
  const folder = ctx.step(`read ${label}`);
  try {
    const content = readFileSync(projectPath(ctx, relative), "utf8");
    writeFileSync(join(folder, "file.ts.txt"), content);
    return { text: content, exists: true, folder };
  } catch {
    return { text: "", exists: false, folder };
  }
}

/**
 * Creates a member of the default tenant whose role holds the given permissions, and signs them up, so journeys act
 * as `name` with `ctx.api(..., { as: name })` and `ctx.tab(name)`.
 *
 * @param {Ctx} ctx The journey
 * @param {string} name The account name
 * @param {string[]} permissions The role's permission ids
 * @returns {Promise<{ roleId: string, userId: string }>} The role and the user
 */
export function member(ctx, name, permissions) {
  return createMember(ctx, name, permissions, FIXTURE);
}
