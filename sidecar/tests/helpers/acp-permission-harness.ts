import { vi } from "vitest";
import type { PermissionOutcome } from "../../src/agent/permission-bus.js";
import { createHeldCalls } from "../../src/agent/held-calls.js";
import type { ToolDecision } from "../../src/agent/provider.js";
import { createAcpAdapter } from "../../src/providers/acp/adapter.js";
import { createAcpPermissionHandler } from "../../src/providers/acp/permissions.js";
import type { ToolCallFields } from "../../src/providers/acp/schemas.js";
import type { JsonValue } from "../../src/protocol/json.js";
import type { TurnSettings } from "../../src/state/settings-types.js";
import { createTestBus } from "./permission-bus.js";
import { TURN_SETTINGS } from "./turn-settings.js";

const ACP_CONVERSATION = "conv-acp-perm";
export const ACP_PROJECT_ROOT = "/srv/app";
export const ACP_ALLOW_OPTION = "opt-allow";
export const ACP_ALWAYS_OPTION = "opt-always";
export const ACP_REJECT_OPTION = "opt-reject";

const APPROVED: PermissionOutcome = {
  isAllowed: true,
  allowedBy: "approved",
};
export const DENIED: PermissionOutcome = {
  isAllowed: false,
  allowedBy: "denied",
};

export function acpSettings(overrides: Partial<TurnSettings>): TurnSettings {
  return { ...TURN_SETTINGS, generationMode: "vibe", ...overrides };
}

/** The options an agent offers for most requests. */
const STANDARD_OPTIONS = [
  { optionId: ACP_ALLOW_OPTION, name: "Allow", kind: "allow_once" },
  { optionId: ACP_ALWAYS_OPTION, name: "Always", kind: "allow_always" },
  { optionId: ACP_REJECT_OPTION, name: "Reject", kind: "reject_once" },
];

export function editCall(path: string): Partial<ToolCallFields> {
  return {
    kind: "edit",
    title: `Edit ${path}`,
    locations: [{ path }],
    content: [{ type: "diff", path, oldText: "a", newText: "b" }],
  };
}

export function commandCall(command: string): Partial<ToolCallFields> {
  return { kind: "execute", title: command, rawInput: { command } };
}

export function request(
  call: Partial<ToolCallFields>,
  options: readonly {
    optionId: string;
    name: string;
    kind: string;
  }[] = STANDARD_OPTIONS,
) {
  return {
    id: 7,
    method: "session/request_permission",
    params: {
      sessionId: "session-1",
      toolCall: { toolCallId: "call-1", ...call },
      options: [...options],
    },
  };
}

/** What the handler answered, as the option it picked or how it declined to pick. */
export function pickedOf(answer: JsonValue): string {
  const text = JSON.stringify(answer);
  const selected = /"optionId":"([^"]+)"/.exec(text);
  if (selected !== null) return selected[1] ?? "";
  return text.includes('"cancelled"') ? "cancelled" : text;
}

/**
 * A handler on a bus whose answer is fixed, recording what it was asked and
 * the order checkpoint and prompt happened in.
 */
export function buildAcpHandler(
  current: TurnSettings,
  outcome: PermissionOutcome = APPROVED,
  hasToolNameInTitle = true,
) {
  const { bus } = createTestBus();
  const order: string[] = [];
  const requestPermission = vi
    .spyOn(bus, "requestPermission")
    .mockImplementation(async () => {
      order.push("prompt");
      return outcome;
    });
  const cancelConversation = vi.spyOn(bus, "cancelConversation");
  const decisions: ToolDecision[] = [];
  const adapter = createAcpAdapter(hasToolNameInTitle);
  const heldCalls = createHeldCalls();
  const handler = createAcpPermissionHandler({
    conversationId: ACP_CONVERSATION,
    permissionBus: bus,
    getSettings: () => current,
    hostProjectRoot: ACP_PROJECT_ROOT,
    moduleRoots: [],
    nameCall: (asked) => adapter.nameCall(asked.toolCall).call,
    onToolDecision: (decision) => decisions.push(decision),
    beforeMutation: () => {
      order.push("checkpoint");
      return Promise.resolve();
    },
    isHeldCall: (callId, call) =>
      !heldCalls.letsThrough(ACP_CONVERSATION, callId, call),
  });
  return {
    handler,
    adapter,
    requestPermission,
    cancelConversation,
    decisions,
    order,
  };
}
