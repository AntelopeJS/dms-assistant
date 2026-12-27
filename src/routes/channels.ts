import {
  Context,
  Controller,
  Get,
  HTTPResult,
  Parameter,
  Post,
  type RequestContext,
} from "@antelopejs/interface-api";
import { AuthUser } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import {
  analystCredentials,
  requestSessionId,
} from "../assistant/member-token";
import {
  authorizeAssistantUser,
  currentAssistantRights,
} from "../assistant/permission";
import { openChannel, postChannelMessage } from "../channels/channel-service";
import { withPostedMessage } from "../channels/message-budget";
import {
  CHANNEL_EVENTS_ROUTE,
  CHANNEL_MESSAGES_ROUTE,
  CHANNEL_RIGHTS_CHECK_INTERVAL_MS,
  CHANNEL_ROUTE_PREFIX,
  CONNECTION_ID_PARAM,
} from "../constants/channels";
import { ensureReloadHost } from "../lifecycle/reload-host";
import { actorName } from "./actor";

/**
 * The browser's way to the sidecar: one event stream per tab to receive, a
 * POST per message to send. Both go through the DMS frontend server, which only
 * relays HTTP, while the sidecar keeps its loopback bind and its WebSocket
 * protocol. Open to every signed-in user holding the assistant permission in
 * their tenant; each stream names that user, their tenant and the modes they
 * may run to the sidecar, and ends once that is no longer so.
 */
export class AIChannelController extends Controller(CHANNEL_ROUTE_PREFIX) {
  @Get(CHANNEL_EVENTS_ROUTE)
  async events(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
  ): Promise<HTTPResult | undefined> {
    const { tenantId, isOwner, modes } = await authorizeAssistantUser(
      ctx,
      user,
    );
    if (modes.includes("builder")) void ensureReloadHost();
    const actor = {
      userId: user._id,
      name: actorName(user),
      tenantId,
      isOwner,
      modes,
    };
    return openChannel(
      ctx,
      actor,
      {
        read: () => currentAssistantRights(user._id, tenantId),
        intervalMs: CHANNEL_RIGHTS_CHECK_INTERVAL_MS,
      },
      undefined,
      analystCredentials(actor, requestSessionId(ctx)),
    );
  }

  @Post(CHANNEL_MESSAGES_ROUTE)
  async messages(
    @Context() ctx: RequestContext,
    @Parameter(CONNECTION_ID_PARAM, "param") connectionId: string,
    @AuthUser() user: User,
  ): Promise<HTTPResult> {
    const { tenantId, isOwner, modes } = await authorizeAssistantUser(
      ctx,
      user,
    );
    const poster = { userId: user._id, tenantId, isOwner, modes };
    return withPostedMessage(ctx, user._id, (message) =>
      postChannelMessage(connectionId, poster, message),
    );
  }
}
