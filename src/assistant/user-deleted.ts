import type { UserDeletedHookPayload } from "@antelopejs/interface-dms/hooks";
import { buildQuery, requestSidecar } from "../sidecar";

const CONVERSATIONS_PATH = "/conversations";
const ERASE_ACTOR_PATH = "/changes/erase-actor";

async function savedPromptsRefusal(
  userId: string,
  tenantIds: readonly string[],
): Promise<string | undefined> {
  try {
    const { eraseUserPrompts } = await import("../prompts/lifecycle");
    await eraseUserPrompts(userId, tenantIds);
    return undefined;
  } catch (error) {
    return `saved prompts (${error instanceof Error ? error.message : String(error)})`;
  }
}

/**
 * The `Hook.USER_DELETED` handler: aborts the user's scheduled runs going on
 * this instance and erases the prompts the user saved in every workspace, schedules included, so no scheduled run opens a conversation
 * for them after the erasure; then has the sidecar delete every conversation
 * the user owns, with its transcript and its agent sessions, and remove the
 * user's name, email and id from every change set. Sends both sidecar
 * requests at once, then throws when an erasure failed or the sidecar does not
 * answer or refuses either, so the DMS logs what it kept. One handler serves
 * all three because the DMS runs a hook's handlers in series and stops at the
 * first that throws.
 */
export async function eraseDeletedUser({
  userId,
  email,
  tenantIds,
}: UserDeletedHookPayload): Promise<void> {
  const savedPrompts = await savedPromptsRefusal(userId, tenantIds);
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
    savedPrompts,
    conversations.isOk ? undefined : `conversations ${conversations.status}`,
    changeSets.isOk ? undefined : `change sets ${changeSets.status}`,
  ].filter((entry) => entry !== undefined);
  if (refused.length > 0) {
    throw new Error(
      `The assistant kept what it holds of a deleted user: it could not erase ${refused.join(" and ")}.`,
    );
  }
}
