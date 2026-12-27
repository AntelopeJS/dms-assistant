import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { ACP_AGENT_NAMES, isAcpAgentName } from "../constants/acp-agents.js";
import type { AcpAgentName } from "../constants/acp-agents.js";
import { CHATGPT_LOGIN_TTL_MS } from "../constants/chatgpt.js";
import { HTTP_STATUS } from "../constants/http.js";
import { checkAcpAgent } from "../providers/acp/check.js";
import { acpSignInOf } from "../providers/acp/sign-in.js";
import { readClaudeLogin } from "../providers/claude/login.js";
import { submitClaudeToken } from "../providers/claude/token-check.js";
import { readAccountStatus } from "../providers/codex/chatgpt/credentials.js";
import {
  createLoginUrl,
  isLoginUrlOpen,
} from "../providers/codex/chatgpt/login.js";
import type { ProviderLogin } from "../providers/login.js";
import { getProviderStatuses } from "../providers/registry.js";
import type { ProviderStatusMap } from "../providers/types.js";
import { keyedRecord } from "../state/keyed-record.js";
import { mergeSettings } from "../state/settings-store.js";
import { PROVIDER_NAMES, type ProviderName } from "../state/types.js";
import { buildSettingsUpdateEvent } from "./chat-events.js";
import { readBody, sendJson } from "./http-io.js";
import type { ApiDeps, ApiRoute } from "./http-routes.js";

/**
 * Random per sidecar process, so the frontend can open the popup once per
 * start.
 */
const BOOT_ID = randomUUID();

/** What `GET /onboarding` answers: where the assistant stands before its first turn. */
interface OnboardingState {
  bootId: string;
  provider: ProviderName;
  /** Every provider as the settings list it, so the popup lists the same ones. */
  providers: ProviderStatusMap;
  logins: Record<ProviderName, ProviderLogin>;
  /** OpenAI's authorize URL for a new attempt, present while Codex is signed out. */
  codexLoginUrl?: string;
}

const ClaudeTokenBodySchema = z.object({ token: z.string() });
const ProviderBodySchema = z.object({ provider: z.enum(PROVIDER_NAMES) });
const AcpCheckBodySchema = z.object({ provider: z.enum(ACP_AGENT_NAMES) });

/**
 * A ChatGPT sign-in never reports `expired`: the store refreshes it on use and
 * forgets one that can no longer be refreshed, which reads as signed out.
 */
function codexLogin(): ProviderLogin {
  const account = readAccountStatus();
  if (!account.isSignedIn) return { status: "signed-out" };
  return { status: "signed-in", source: "chatgpt", email: account.email };
}

/**
 * An ACP agent keeps its own sign-in, which only the agent can say it holds:
 * until it was started or checked, the login is unchecked.
 */
function acpLogin(agent: AcpAgentName): ProviderLogin {
  const state = acpSignInOf(agent);
  if (state === "signed-in")
    return { status: "signed-in", source: "agent-cli" };
  return { status: state };
}

function loginOf(name: ProviderName, codex: ProviderLogin): ProviderLogin {
  if (isAcpAgentName(name)) return acpLogin(name);
  return name === "claude" ? readClaudeLogin() : codex;
}

/** The sign-in attempt the popup offers, kept while it is open and has at least half its lifetime left. */
let offeredLogin: { url: string; mintedAt: number } | undefined;

/**
 * The popup reads the state every 2 s while it waits for ChatGPT: each read
 * answers the same attempt, so the polling mints no new one.
 */
async function offeredLoginUrl(port: number): Promise<string> {
  const now = Date.now();
  if (
    offeredLogin !== undefined &&
    now - offeredLogin.mintedAt < CHATGPT_LOGIN_TTL_MS / 2 &&
    isLoginUrlOpen(offeredLogin.url)
  ) {
    return offeredLogin.url;
  }
  offeredLogin = { url: await createLoginUrl(port), mintedAt: now };
  return offeredLogin.url;
}

async function buildOnboardingState(deps: ApiDeps): Promise<OnboardingState> {
  const codex = codexLogin();
  if (codex.status !== "signed-out") offeredLogin = undefined;
  return {
    bootId: BOOT_ID,
    provider: deps.settingsStore.get().provider,
    providers: getProviderStatuses({ hostProjectRoot: deps.hostProjectRoot }),
    logins: keyedRecord(PROVIDER_NAMES, (name) => loginOf(name, codex)),
    codexLoginUrl:
      codex.status === "signed-out"
        ? await offeredLoginUrl(deps.port)
        : undefined,
  };
}

function parseBody<T extends z.ZodType>(schema: T, body: string) {
  try {
    return schema.safeParse(JSON.parse(body));
  } catch {
    return schema.safeParse(null);
  }
}

async function postClaudeToken(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = parseBody(ClaudeTokenBodySchema, await readBody(req));
  if (!body.success) {
    sendJson(res, HTTP_STATUS.BAD_REQUEST, { message: "Missing token." });
    return;
  }
  sendJson(res, HTTP_STATUS.OK, await submitClaudeToken(body.data.token));
}

async function postProvider(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ApiDeps,
): Promise<void> {
  const body = parseBody(ProviderBodySchema, await readBody(req));
  if (!body.success) {
    sendJson(res, HTTP_STATUS.BAD_REQUEST, { message: "Unknown provider." });
    return;
  }
  const next = mergeSettings(deps.settingsStore.get(), {
    provider: body.data.provider,
  });
  deps.settingsApplier.apply(next);
  sendJson(res, HTTP_STATUS.OK, await buildOnboardingState(deps));
}

/**
 * Starts the agent the body names and asks it for a session, tells every open
 * chat the statuses the check left, and answers the onboarding state: the way
 * to find out whether a sign-in made in a terminal took.
 */
async function postAcpCheck(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ApiDeps,
): Promise<void> {
  const body = parseBody(AcpCheckBodySchema, await readBody(req));
  if (!body.success) {
    sendJson(res, HTTP_STATUS.BAD_REQUEST, { message: "Unknown ACP agent." });
    return;
  }
  await checkAcpAgent(body.data.provider, {
    hostProjectRoot: deps.hostProjectRoot,
    allowLocalSkills: deps.settingsStore.get().allowLocalSkills,
  });
  const services = deps.services();
  if (services !== undefined) {
    services.chatSocketRegistry.broadcast(buildSettingsUpdateEvent(services));
  }
  sendJson(res, HTTP_STATUS.OK, await buildOnboardingState(deps));
}

/**
 * The first-run popup's routes: the state it reads, the Claude token it
 * submits, the provider it picks and the ACP agent it asks to check its
 * sign-in. No answer carries a token.
 */
export const ONBOARDING_ROUTES: readonly ApiRoute[] = [
  {
    method: "GET",
    pattern: /^\/onboarding$/,
    handle: async (_req, res, deps) =>
      sendJson(res, HTTP_STATUS.OK, await buildOnboardingState(deps)),
  },
  {
    method: "POST",
    pattern: /^\/onboarding\/claude-token$/,
    handle: postClaudeToken,
  },
  {
    method: "POST",
    pattern: /^\/onboarding\/provider$/,
    handle: postProvider,
  },
  {
    method: "POST",
    pattern: /^\/onboarding\/acp-check$/,
    handle: postAcpCheck,
  },
];
