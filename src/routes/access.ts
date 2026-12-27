import {
  Context,
  Controller,
  Get,
  HTTPResult,
  type RequestContext,
} from "@antelopejs/interface-api";
import type { MemberAiState } from "@antelopejs/interface-dms/ai";
import { AuthUser } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { authorizeAssistantUser } from "../assistant/permission";
import { ROUTE_PREFIX } from "../constants/module";
import { readMemberState, readMyAgentsPath } from "../dms-ai";
import { isDevelopment } from "../runtime-mode";
import type { AssistantAccess, AssistantStatus } from "../types";
import { readStatus } from "./status";

const ACCESS_PATH = "/access";
const NO_STORE = { "Cache-Control": "no-store" };

/** In development, what the assistant may do while the DMS has no AI settings to say otherwise. */
const DEVELOPMENT_ACCESS = { read: "data", act: false } as const;

/** What a production member may do when the DMS cannot say: nothing. */
const NO_ACCESS = { read: false, act: false } as const;

/** What decides the answer besides the user: what the DMS says of them, what the sidecar says of itself, and the page members link their agent on. */
interface AccessInputs {
  user: User;
  state: MemberAiState | undefined;
  status: AssistantStatus;
  myAgentsPath: string;
}

function developmentAccess({
  user,
  state,
  status,
  myAgentsPath,
}: AccessInputs): AssistantAccess {
  return {
    read: state?.read ?? DEVELOPMENT_ACCESS.read,
    act: state?.act ?? DEVELOPMENT_ACCESS.act,
    subscription: "machine",
    provider: status.provider,
    linked: true,
    configured: status.access?.configured ?? false,
    production: false,
    isOwner: user.owner === true,
    myAgentsPath,
  };
}

function productionAccess({
  user,
  state,
  status,
  myAgentsPath,
}: AccessInputs): AssistantAccess {
  const subscription = state?.subscription ?? status.access?.subscription;
  const isMember = subscription === "member";
  return {
    read: state?.read ?? NO_ACCESS.read,
    act: state?.act ?? NO_ACCESS.act,
    subscription: subscription === "server" ? "server" : "member",
    provider: isMember ? state?.linked : status.provider,
    linked: isMember ? state?.linked !== undefined : true,
    configured: status.access?.configured ?? false,
    production: true,
    isOwner: user.owner === true,
    myAgentsPath,
  };
}

/**
 * What the signed-in user's assistant may do and on whose subscription, from
 * what the DMS lets them and what the sidecar can run. Without an answer from
 * the DMS, a production member may do nothing and a developer keeps the
 * machine's defaults.
 */
async function readAccess(
  user: User,
  tenantId: string,
): Promise<AssistantAccess> {
  const [dev, status, state] = await Promise.all([
    isDevelopment(),
    readStatus(user),
    readMemberState(user._id, tenantId).catch(() => undefined),
  ]);
  const myAgentsPath = readMyAgentsPath();
  const inputs = { user, state, status, myAgentsPath };
  return dev ? developmentAccess(inputs) : productionAccess(inputs);
}

/**
 * The assistant's access state, for the chat's header. Open to every signed-in
 * user holding the assistant permission in their tenant, like the chat's
 * routes.
 */
export class AIAccessController extends Controller(ROUTE_PREFIX) {
  @Get(ACCESS_PATH)
  async access(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
  ): Promise<HTTPResult> {
    const { tenantId } = await authorizeAssistantUser(ctx, user);
    return HTTPResult.withHeaders(await readAccess(user, tenantId), NO_STORE);
  }
}
