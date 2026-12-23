import {
  Context,
  Controller,
  Get,
  HTTPResult,
  Parameter,
  type RequestContext,
} from "@antelopejs/interface-api";
import { AuthUser } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { authorizeAssistantUser } from "../assistant/permission";
import { ROUTE_PREFIX } from "../constants/module";
import {
  ensureSidecarRunning,
  hasSidecarGivenUp,
  isSidecarDisabled,
  isSidecarRunning,
} from "../lifecycle/spawn-sidecar";
import { type QueryValue, queryText } from "./query-text";

const NO_START = "false";

/**
 * Status only: the port and the client credential stay on the server, since
 * the browser reaches the sidecar through the channel routes. A probe revives
 * the sidecar, so navigation transparently respawns it after its idle shutdown
 * and the panel reappears on the same page load. One with `start=false` does
 * not: the dashboard's server render asks so, since a sidecar starting meanwhile
 * slows the page. Answers every user allowed to chat, with the assistant modes
 * they may run.
 */
export class AISidecarInfoController extends Controller(ROUTE_PREFIX) {
  @Get("/sidecar-info")
  async sidecarInfo(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @Parameter("start", "query") start?: QueryValue,
  ) {
    const { modes } = await authorizeAssistantUser(ctx, user);
    if (queryText(start) !== NO_START) await ensureSidecarRunning();
    return HTTPResult.withHeaders(
      {
        isRunning: isSidecarRunning(),
        hasGivenUp: hasSidecarGivenUp(),
        disabled: isSidecarDisabled(),
        modes,
      },
      { "Cache-Control": "no-store" },
    );
  }
}
