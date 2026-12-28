import type { ServerResponse } from "node:http";
import { defaultModeOf } from "../agent/effective-mode.js";
import { getBuilderAvailable } from "../builder/capability.js";
import { HTTP_STATUS } from "../constants/http.js";
import { getProviderStatuses } from "../providers/registry.js";
import { readSidecarVersion } from "../state/sidecar-version.js";
import { accessStatusOf } from "./access-status.js";
import { type ViewerActivity, viewerActivity } from "./chat-events.js";
import { sendJson } from "./http-io.js";
import type { ApiDeps } from "./http-routes.js";
import type { SidecarServices } from "./services.js";

const NO_ACTIVITY: ViewerActivity = {
  workingConversations: 0,
  pendingApprovals: 0,
  pendingQuestions: 0,
};

function statusOf(activity: ViewerActivity) {
  if (activity.pendingApprovals + activity.pendingQuestions > 0) {
    return "waiting";
  }
  return activity.workingConversations > 0 ? "working" : "ready";
}

/**
 * The assistant's status. Its counts and its `status` cover the conversations
 * `viewer` may see, as their conversation list
 * does; a request naming nobody is read as a connection that named no actor.
 */
export async function statusRoute(
  res: ServerResponse,
  deps: ApiDeps,
  viewer: string | null,
) {
  const services = deps.services();
  const settings = deps.settingsStore.get();
  const activity =
    services === undefined ? NO_ACTIVITY : viewerActivity(services, viewer);
  sendJson(res, HTTP_STATUS.OK, {
    status: statusOf(activity),
    provider: settings.provider,
    providers: getProviderStatuses({
      hostProjectRoot: deps.hostProjectRoot,
    }),
    builderAvailable: getBuilderAvailable(),
    mode: defaultModeOf(settings),
    generationMode: settings.generationMode,
    ...activity,
    access: accessStatusOf(deps.profile, deps.hostProjectRoot),
    port: deps.port,
    version: await readSidecarVersion(),
    checkpointsAvailable: services?.checkpoints.isAvailable() ?? false,
  });
}

/** Whether anyone's turn runs or waits, for the backend to let it end before it stops the sidecar. */
export function busyRoute(
  res: ServerResponse,
  services: SidecarServices | undefined,
): void {
  sendJson(res, HTTP_STATUS.OK, {
    isBusy: services?.pendingQueue.isDraining() ?? false,
  });
}
