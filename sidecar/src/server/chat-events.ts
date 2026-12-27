import { createHash } from "node:crypto";
import type { ConversationModes } from "../agent/conversation-modes.js";
import type { PendingRequest } from "../agent/permission-bus.js";
import type { PendingQuestion } from "../agent/question-bus.js";
import { getBuilderAvailable } from "../builder/capability.js";
import {
  type AskQuestionEventType,
  type ConversationListEventType,
  type ConversationSnapshotEventType,
  type ConversationSummaryType,
  type DataResultEventType,
  EVENT_TYPES,
  type PermissionRequestEventType,
  type SettingsUpdateEventType,
  type SnapshotMessageType,
} from "../protocol/events.js";
import type { ClientHelloMsgType } from "../protocol/messages.js";
import type { NoticeType } from "../protocol/notices.js";
import { storedToolItem } from "../audit/activity-target.js";
import type { Checkpoints } from "../checkpoints/checkpoints.js";
import { getProviderStatuses } from "../providers/registry.js";
import { toolItemOf } from "../providers/tool-items.js";
import type { ConversationStore } from "../state/conversations.js";
import type {
  ChangeSetRecord,
  Notice,
  StoredConversationSummary,
  StoredMessage,
} from "../state/types.js";
import type { SocketSender } from "./host-socket-registry.js";
import type { SidecarServices } from "./services.js";

/** What a conversation's snapshot reads. */
export interface SnapshotServices {
  conversationStore: Pick<ConversationStore, "get">;
  checkpoints: Pick<Checkpoints, "forConversation">;
  conversationModes: Pick<ConversationModes, "describe">;
}

const DIGEST_ALGORITHM = "sha256";
const DIGEST_ENCODING = "base64url";

/** Audit-only records: they drive the activity log, not the visible transcript. */
const HIDDEN_ROLES: readonly StoredMessage["role"][] = ["permission"];
/** Fields of a stored message the chat never reads back. */
const AUDIT_ONLY_FIELDS: ReadonlyArray<keyof Omit<StoredMessage, "notice">> = [
  "requestId",
  "kind",
  "alwaysAsk",
  "summary",
  "args",
  "requestedAtMs",
  "expiresAtMs",
  "feedback",
  "decidedBy",
  "decision",
];

/**
 * A stored notice as the chat is sent it: an expired request carries what its
 * tool does, read from the tool's name, which is all the notice keeps.
 */
function toWireNotice(notice: Notice): NoticeType {
  if (notice.kind !== "permission_expired") return notice;
  return { ...notice, item: toolItemOf(notice.toolName, {}) };
}

function toSnapshotMessage(message: StoredMessage): SnapshotMessageType {
  const { notice, ...copy } = message;
  for (const field of AUDIT_ONLY_FIELDS) delete copy[field];
  const snapshot: SnapshotMessageType = copy;
  if (notice !== undefined) snapshot.notice = toWireNotice(notice);
  if (message.role === "tool_use") {
    snapshot.item = storedToolItem(message.toolName ?? "", message.content);
  }
  return snapshot;
}

/**
 * What tells a message apart from any other version of itself. A stored
 * message's content never changes (`patchMessages` cannot touch it), so its
 * length stands for it and a long chat costs little to name.
 */
function fingerprintOf(message: SnapshotMessageType): string {
  return JSON.stringify({ ...message, content: message.content.length });
}

/** The transcript to send: whole, or what follows the part the chat holds. */
function transcriptAfter(
  messages: SnapshotMessageType[],
  holds: ClientHelloMsgType["holds"],
): Pick<ConversationSnapshotEventType, "messages" | "digest" | "after"> {
  const hash = createHash(DIGEST_ALGORITHM);
  const held = messages.slice(0, holds?.count ?? 0);
  const rest = messages.slice(held.length);
  for (const message of held) hash.update(fingerprintOf(message));
  const heldDigest = hash.copy().digest(DIGEST_ENCODING);
  for (const message of rest) hash.update(fingerprintOf(message));
  const digest = hash.digest(DIGEST_ENCODING);
  return holds?.digest === heldDigest
    ? { messages: rest, digest, after: held.length }
    : { messages, digest };
}

/** The conversation as the chat draws it. `holds` is what a returning chat still has of it. */
export function buildSnapshotEvent(
  services: SnapshotServices,
  conversationId: string,
  holds?: ClientHelloMsgType["holds"],
): ConversationSnapshotEventType | null {
  const conversation = services.conversationStore.get(conversationId);
  if (conversation === null) return null;
  return {
    type: EVENT_TYPES.CONVERSATION_SNAPSHOT,
    conversationId,
    ...transcriptAfter(
      conversation.messages
        .filter((m) => !HIDDEN_ROLES.includes(m.role))
        .map(toSnapshotMessage),
      holds,
    ),
    changeSets: services.checkpoints.forConversation(conversationId),
    mode: services.conversationModes.describe(conversationId),
    totalTokens: conversation.tokenUsage?.totalTokens ?? 0,
    cacheReadTokens: conversation.tokenUsage?.cacheReadTokens ?? 0,
    model: conversation.model,
  };
}

/**
 * The files the conversation's change sets still change, and those only its
 * undone sets touched: a chat whose every change was undone reads so in the
 * history rather than "no changes".
 */
function fileCounts(changeSets: readonly ChangeSetRecord[]) {
  const applied = new Set<string>();
  const undone = new Set<string>();
  for (const changeSet of changeSets) {
    const paths = changeSet.state === "applied" ? applied : undone;
    for (const file of changeSet.files) paths.add(file.path);
  }
  for (const path of applied) undone.delete(path);
  return { filesChanged: applied.size, filesUndone: undone.size };
}

function enrichSummary(
  services: SidecarServices,
  summary: StoredConversationSummary,
  changeSets: readonly ChangeSetRecord[],
): ConversationSummaryType {
  const { id } = summary;
  return {
    ...summary,
    ...fileCounts(changeSets),
    isRunning: services.turns.isRunning(id),
    pendingApprovals: services.permissionBus.countPending(id),
    pendingQuestions: services.questionBus.countPending(id),
    generationMode: services.conversationModes.describe(id).generationMode,
    assistant: services.conversationModes.describe(id).assistant,
  };
}

function listConversations(
  services: SidecarServices,
  viewerId: string | null,
): ConversationSummaryType[] {
  const changeSets = new Map<string, ChangeSetRecord[]>();
  for (const changeSet of services.checkpoints.all()) {
    const own = changeSets.get(changeSet.conversationId);
    if (own === undefined)
      changeSets.set(changeSet.conversationId, [changeSet]);
    else own.push(changeSet);
  }
  return services.conversationStore
    .list(viewerId)
    .map((summary) =>
      enrichSummary(services, summary, changeSets.get(summary.id) ?? []),
    );
}

/** What the assistant is doing in the conversations a viewer may see. */
export interface ViewerActivity {
  workingConversations: number;
  pendingApprovals: number;
  pendingQuestions: number;
  /** The newest failure of those conversations. */
  lastError?: string;
}

/**
 * The work and the waiting requests of the conversations `viewerId` may see,
 * read off the same summaries as their list: the tab's counts agree with the
 * list it shows, whoever else's turns run.
 */
export function viewerActivity(
  services: SidecarServices,
  viewerId: string | null,
): ViewerActivity {
  const conversations = listConversations(services, viewerId);
  const total = (count: (c: ConversationSummaryType) => number): number =>
    conversations.reduce((sum, c) => sum + count(c), 0);
  return {
    workingConversations: total((c) => (c.isRunning ? 1 : 0)),
    pendingApprovals: total((c) => c.pendingApprovals),
    pendingQuestions: total((c) => c.pendingQuestions),
    lastError: services.turns.lastError(conversations.map((c) => c.id)),
  };
}

/** The conversations `viewerId` may see; see `isVisibleTo`. */
export function buildConversationListEvent(
  services: SidecarServices,
  viewerId: string | null,
): ConversationListEventType {
  return {
    type: EVENT_TYPES.CONVERSATION_LIST,
    conversations: listConversations(services, viewerId),
  };
}

/**
 * Keeps every open drawer's "Active" group live, and the launcher of every tab
 * whose panel is closed: those only said hello as a host. A socket that is both
 * gets the list once. Each socket gets the list of the actor it was told of.
 */
export function broadcastConversationList(services: SidecarServices): void {
  const byViewer = new Map<string | null, ConversationListEventType>();
  const listFor = (socket: SocketSender): ConversationListEventType => {
    const viewerId = services.viewers.get(socket) ?? null;
    const built =
      byViewer.get(viewerId) ?? buildConversationListEvent(services, viewerId);
    byViewer.set(viewerId, built);
    return built;
  };
  services.chatSocketRegistry.broadcastEach(listFor);
  services.hostSocketRegistry.broadcastEach(
    listFor,
    services.chatSocketRegistry.isChat,
  );
}

export function sendConversationMode(
  services: SidecarServices,
  conversationId: string,
): void {
  services.chatSocketRegistry.send(conversationId, {
    type: EVENT_TYPES.CONVERSATION_MODE,
    ...services.conversationModes.describe(conversationId),
  });
}

export function sendRulesState(
  services: SidecarServices,
  conversationId: string,
): void {
  services.chatSocketRegistry.send(conversationId, {
    type: EVENT_TYPES.RULES_STATE,
    conversationId,
    rules: services.permissionBus.listRules(conversationId),
  });
}

/** What showing a notice reads and writes. */
export interface NoticeServices {
  conversationStore: Pick<ConversationStore, "appendMessage">;
  chatSocketRegistry: Pick<SidecarServices["chatSocketRegistry"], "send">;
}

/** Stores a notice in the transcript and shows it live. */
export function emitNotice(
  services: NoticeServices,
  conversationId: string,
  notice: Notice,
): void {
  services.conversationStore.appendMessage(conversationId, {
    role: "notice",
    content: "",
    notice,
    timestampMs: notice.timestampMs,
  });
  services.chatSocketRegistry.send(conversationId, {
    type: EVENT_TYPES.NOTICE,
    conversationId,
    notice: toWireNotice(notice),
  });
}

/** Stores a value the DMS addressed to the user alone in the transcript and shows it live; the model never receives it. */
export function emitDataResult(
  services: NoticeServices,
  conversationId: string,
  text: string,
  callId: string | undefined,
): void {
  const timestampMs = Date.now();
  const stored: StoredMessage = {
    role: "data_result",
    content: text,
    timestampMs,
  };
  const event: DataResultEventType = {
    type: EVENT_TYPES.DATA_RESULT,
    conversationId,
    content: text,
    timestampMs,
  };
  if (callId !== undefined) {
    stored.callId = callId;
    event.callId = callId;
  }
  services.conversationStore.appendMessage(conversationId, stored);
  services.chatSocketRegistry.send(conversationId, event);
}

export function buildPermissionRequestEvent(
  request: PendingRequest,
): PermissionRequestEventType {
  return { type: EVENT_TYPES.PERMISSION_REQUEST, ...request };
}

export function buildAskQuestionEvent(
  question: PendingQuestion,
): AskQuestionEventType {
  return { type: EVENT_TYPES.ASK_QUESTION, ...question };
}

export function buildSettingsUpdateEvent(
  services: Pick<SidecarServices, "settingsStore" | "hostProjectRoot">,
): SettingsUpdateEventType {
  return {
    type: EVENT_TYPES.SETTINGS_UPDATE,
    settings: services.settingsStore.get(),
    builderAvailable: getBuilderAvailable(),
    providers: getProviderStatuses({
      hostProjectRoot: services.hostProjectRoot,
    }),
  };
}

function providerStatusesKey(
  services: Pick<SidecarServices, "hostProjectRoot">,
): string {
  return JSON.stringify(
    getProviderStatuses({ hostProjectRoot: services.hostProjectRoot }),
  );
}

/**
 * Runs `task`, then tells every open chat the providers' statuses when the
 * task changed them, as a turn that finds its ACP agent signed out does, so
 * no chat goes on offering an agent that cannot run.
 */
export async function broadcastingStatusChanges<T>(
  services: Pick<
    SidecarServices,
    "settingsStore" | "hostProjectRoot" | "chatSocketRegistry"
  >,
  task: () => Promise<T>,
): Promise<T> {
  const before = providerStatusesKey(services);
  try {
    return await task();
  } finally {
    if (providerStatusesKey(services) !== before) {
      services.chatSocketRegistry.broadcast(buildSettingsUpdateEvent(services));
    }
  }
}
