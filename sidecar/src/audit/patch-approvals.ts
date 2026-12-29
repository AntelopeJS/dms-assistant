import { z } from "zod";
import type { PendingRequest } from "../agent/permission-bus.js";
import { patchDiff } from "../agent/permission-preview.js";
import { JsonValueSchema } from "../protocol/json.js";
import { changeCallId } from "../providers/codex/adapter.js";
import { CODEX_TOOL_NAMES } from "../providers/codex/tool-items.js";
import type { ConversationEntry } from "../state/conversations.js";
import type { StoredMessage } from "../state/types.js";
import type { ActivityRecord } from "./activity.js";
import type { ActivityFileDiff } from "./activity-query.js";

interface Approvals {
  entries: ConversationEntry[];
  pending: PendingRequest[];
}

type Approval = Pick<
  StoredMessage,
  "toolName" | "callId" | "requestId" | "args"
>;

const PatchArgsSchema = z
  .object({ changes: z.array(JsonValueSchema) })
  .catch({ changes: [] });

function perFile<Asked extends Approval>(approval: Asked): Asked[] {
  const { toolName, callId, requestId } = approval;
  if (toolName !== CODEX_TOOL_NAMES.FILE_CHANGE || callId === undefined) {
    return [approval];
  }
  const { changes } = PatchArgsSchema.parse(approval.args);
  if (changes.length === 0) return [approval];
  return changes.map((args, index) => ({
    ...approval,
    callId: changeCallId(callId, index),
    requestId: changeCallId(requestId ?? callId, index),
    args,
  }));
}

function askedChanges(
  approvals: readonly Approval[],
): ReadonlyMap<string | undefined, string> {
  return new Map(
    approvals
      .filter(
        ({ toolName, args }) =>
          toolName === CODEX_TOOL_NAMES.FILE_CHANGE && args !== undefined,
      )
      .map(({ callId, args }) => [callId, JSON.stringify(args)]),
  );
}

function withAskedChanges(
  entry: ConversationEntry,
  requests: readonly PendingRequest[],
): ConversationEntry {
  const messages = entry.conversation.messages.flatMap((message) =>
    message.role === "permission" ? perFile(message) : [message],
  );
  const changes = askedChanges([
    ...messages.filter(({ role }) => role === "permission"),
    ...requests.filter(({ conversationId }) => conversationId === entry.id),
  ]);
  if (changes.size === 0) return entry;
  return {
    ...entry,
    conversation: {
      ...entry.conversation,
      messages: messages.map((message) => {
        const change = changes.get(message.callId);
        return message.role === "tool_use" && change !== undefined
          ? { ...message, content: change }
          : message;
      }),
    },
  };
}

/**
 * Codex asks once for a whole patch and reports one call per file, which names
 * no diff: the approval of a patch becomes one per file, under the id of that
 * file's call, and the call carries the change the person was asked about.
 */
export function approvalsPerFile({ entries, pending }: Approvals): Approvals {
  const requests = pending.flatMap(perFile);
  return {
    entries: entries.map((entry) => withAskedChanges(entry, requests)),
    pending: requests,
  };
}

/**
 * The diff the person was asked about, for a patch: the change set of the turn
 * holds everything the turn wrote to the file.
 */
export function askedPatchDiff(
  record: ActivityRecord,
): ActivityFileDiff[] | undefined {
  if (!record.isAsked || record.item?.type !== "file_change") return undefined;
  const edit = record.item.changes[0]?.edit;
  if (edit?.type !== "patch") return undefined;
  const { hunks } = patchDiff(edit, null);
  return hunks.length === 0 ? undefined : [{ path: record.target, hunks }];
}
