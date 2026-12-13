import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { HTTP_STATUS } from "../constants/http.js";
import { forgetOwnerConversations } from "./forget-conversation.js";
import { readBody, sendJson } from "./http-io.js";
import type { SidecarServices } from "./services.js";

const EraseActorBodySchema = z.object({
  userId: z.string().min(1),
  email: z.string().min(1),
});

function readErasedPerson(raw: string) {
  try {
    const parsed = EraseActorBodySchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Removes the name, email and id of a deleted account from every change set,
 * and answers the ids of the change sets it changed once they are on disk. A
 * request that names no account, or an empty one, erases nothing.
 */
export async function eraseChangeSetActorRoute(
  req: IncomingMessage,
  res: ServerResponse,
  services: SidecarServices | undefined,
): Promise<void> {
  const person = readErasedPerson(await readBody(req));
  if (person === undefined) {
    sendJson(res, HTTP_STATUS.BAD_REQUEST, { message: "Name the user." });
    return;
  }
  if (services === undefined) {
    sendJson(res, HTTP_STATUS.UNAVAILABLE, { message: "Not ready." });
    return;
  }
  const erased = await services.checkpoints.eraseActor(person);
  await services.checkpoints.flush();
  sendJson(res, HTTP_STATUS.OK, { erased });
}

/**
 * Deletes every conversation the person `owner` names owns, and answers their
 * ids once they are gone from the disk. A request that names no owner deletes
 * nothing.
 */
export async function deleteOwnerConversationsRoute(
  res: ServerResponse,
  services: SidecarServices | undefined,
  owner: string | undefined,
): Promise<void> {
  if (owner === undefined) {
    sendJson(res, HTTP_STATUS.BAD_REQUEST, { message: "Name the owner." });
    return;
  }
  if (services === undefined) {
    sendJson(res, HTTP_STATUS.UNAVAILABLE, { message: "Not ready." });
    return;
  }
  const deleted = await forgetOwnerConversations(services, owner);
  await services.conversationStore.flush();
  sendJson(res, HTTP_STATUS.OK, { deleted });
}
