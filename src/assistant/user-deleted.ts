import type { UserDeletedHookPayload } from "@antelopejs/interface-dms/hooks";
import { buildQuery, requestSidecar } from "../sidecar";

const CONVERSATIONS_PATH = "/conversations";
const ERASE_ACTOR_PATH = "/changes/erase-actor";

/**
 * The `Hook.USER_DELETED` handler: has the sidecar delete every conversation
 * the user owns, with its transcript and its agent sessions, and remove the
 * user's name, email and id from every change set. Sends both requests at
 * once, then throws when the sidecar does not answer or refuses either, so the
 * DMS logs what it kept. One handler serves both because the DMS runs a hook's
 * handlers in series and stops at the first that throws.
 */
export async function eraseDeletedUser({
  userId,
  email,
}: UserDeletedHookPayload): Promise<void> {
  const [conversations, changeSets] = await Promise.all([
    requestSidecar(`${CONVERSATIONS_PATH}${buildQuery({ owner: userId })}`, {
      method: "DELETE",
    }),
    requestSidecar(ERASE_ACTOR_PATH, {
      method: "POST",
      body: { userId, email },
    }),
  ]);
  const refused = [
    conversations.isOk ? undefined : `conversations ${conversations.status}`,
    changeSets.isOk ? undefined : `change sets ${changeSets.status}`,
  ].filter((entry) => entry !== undefined);
  if (refused.length > 0) {
    throw new Error(
      `The assistant kept what it holds of a deleted user: the sidecar refused ${refused.join(" and ")}.`,
    );
  }
}
