import type { UserDeletedHookPayload } from "@antelopejs/interface-dms/hooks";
import { buildQuery, requestSidecar } from "../sidecar";

const CONVERSATIONS_PATH = "/conversations";

/**
 * The `Hook.USER_DELETED` handler: has the sidecar delete every conversation
 * the user owns, with its transcript and its agent sessions. Throws when the
 * sidecar does not answer or refuses, so the DMS logs the conversations kept.
 */
export async function eraseUserConversations({
  userId,
}: UserDeletedHookPayload): Promise<void> {
  const response = await requestSidecar(
    `${CONVERSATIONS_PATH}${buildQuery({ owner: userId })}`,
    { method: "DELETE" },
  );
  if (!response.isOk) {
    throw new Error(
      `The assistant kept the conversations of a deleted user: the sidecar answered ${response.status}.`,
    );
  }
}
