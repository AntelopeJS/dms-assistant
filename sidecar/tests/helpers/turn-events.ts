import { createEditTracker } from "../../src/agent/edit-tracker.js";
import { createHeldCalls, type HeldCalls } from "../../src/agent/held-calls.js";
import type { RunnerEvent } from "../../src/agent/runner-events.js";
import {
  type CallDecision,
  createCallAudit,
} from "../../src/audit/call-audit.js";
import type { AnyServerEventType } from "../../src/protocol/events.js";
import {
  type ActiveTurn,
  createTurnRegistry,
} from "../../src/server/turn-registry.js";
import {
  handleTurnEvent,
  type TurnEventServices,
} from "../../src/server/turns.js";
import type { StoredMessage } from "../../src/state/types.js";

export const TURN_CONVERSATION_ID = "conv-turn-events";

/** A call decided between two events of its turn, as the sidecar records it. */
interface DecisionStep extends CallDecision {
  type: "decision";
  callId: string;
}

export type TurnStep = RunnerEvent | DecisionStep;

interface PlayedTurn {
  turn: ActiveTurn;
  heldCalls: HeldCalls;
  stored: StoredMessage[];
  /** The files the turn's calls edited, in order. */
  editedFiles: string[];
}

export function playTurn(
  steps: readonly TurnStep[],
  heldCalls: HeldCalls = createHeldCalls(),
  onSend: (event: AnyServerEventType) => void = () => {},
): PlayedTurn {
  const turns = createTurnRegistry();
  const turn = turns.begin({
    conversationId: TURN_CONVERSATION_ID,
    request: "Edit",
    isAutoFix: false,
    checkpoint: { ready: async () => {}, finish: async () => null },
  });
  const ignore = () => {};
  const stored: StoredMessage[] = [];
  const editTracker = createEditTracker();
  const callAudit = createCallAudit();
  const services: TurnEventServices = {
    turns,
    editTracker,
    heldCalls,
    conversationStore: {
      get: () => null,
      appendMessage: (_id, message) => {
        stored.push(message);
      },
      patchMessages: (_id, matches, patch) => {
        for (const message of stored) {
          if (matches(message)) Object.assign(message, patch);
        }
      },
    },
    callAudit,
    chatSocketRegistry: { send: (_conversationId, event) => onSend(event) },
    liveTurns: { append: ignore, end: ignore },
    permissionBus: { cancelCall: ignore, cancelConversation: ignore },
    questionBus: { cancelCall: ignore, cancelConversation: ignore },
  };
  for (const step of steps) {
    if (step.type === "decision") {
      callAudit.record(TURN_CONVERSATION_ID, step.callId, step);
    } else {
      handleTurnEvent(services, TURN_CONVERSATION_ID, step);
    }
  }
  return {
    turn,
    heldCalls,
    stored,
    editedFiles: editTracker.getEditedFiles(TURN_CONVERSATION_ID),
  };
}
