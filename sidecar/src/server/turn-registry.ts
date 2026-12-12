import type { TurnCheckpoint } from "../checkpoints/checkpoints.js";
import type { JsonValue } from "../protocol/json.js";
import type { ToolItem } from "../protocol/tool-items.js";
import {
  type ChangeSetActor,
  EMPTY_TOKEN_USAGE,
  type TokenUsage,
} from "../state/types.js";

/** A tool call of the running turn that has not ended yet. */
interface OpenCall {
  toolName: string;
  args: JsonValue;
  item: ToolItem;
  startedAtMs: number;
}

/** What the sidecar tracks about one running turn. */
export interface ActiveTurn {
  conversationId: string;
  /** The user's request, shortened into the change set title. */
  request: string;
  isAutoFix: boolean;
  asker?: ChangeSetActor;
  pagePath?: string;
  checkpoint: TurnCheckpoint;
  openCalls: Map<string, OpenCall>;
  /** Calls that may have changed files, stamped with the change set at the end. */
  mutatingCallIds: string[];
  approvalsNeeded: number;
  builderOps: number;
  usage: TokenUsage;
  /** The turn is finishing: a hook that settles from now on takes no reload hold. */
  isEnding: boolean;
}

interface BeginTurnOptions {
  conversationId: string;
  request: string;
  isAutoFix: boolean;
  asker?: ChangeSetActor;
  pagePath?: string;
  checkpoint: TurnCheckpoint;
}

/** The running turn of each conversation, and the auto-fix stop switches. */
export interface TurnRegistry {
  begin(options: BeginTurnOptions): ActiveTurn;
  get(conversationId: string): ActiveTurn | undefined;
  end(conversationId: string): void;
  isRunning(conversationId: string): boolean;
  runningCount(): number;
  runningIds(): string[];
  /** stop_autofix: the remaining auto-fix attempts of the chat are skipped. */
  stopAutoFix(conversationId: string): void;
  isAutoFixStopped(conversationId: string): boolean;
  resetAutoFix(conversationId: string): void;
  /** The newest failure among `conversationIds`, or none when none of them failed. */
  lastError(conversationIds: Iterable<string>): string | undefined;
  recordError(conversationId: string, message: string): void;
}

export function createTurnRegistry(): TurnRegistry {
  const turns = new Map<string, ActiveTurn>();
  const autoFixStopped = new Set<string>();
  let errorCount = 0;
  const errors = new Map<string, { message: string; order: number }>();
  return {
    begin(options) {
      const turn: ActiveTurn = {
        ...options,
        openCalls: new Map(),
        mutatingCallIds: [],
        approvalsNeeded: 0,
        builderOps: 0,
        usage: EMPTY_TOKEN_USAGE,
        isEnding: false,
      };
      turns.set(options.conversationId, turn);
      return turn;
    },
    get: (conversationId) => turns.get(conversationId),
    end: (conversationId) => {
      turns.delete(conversationId);
    },
    isRunning: (conversationId) => turns.has(conversationId),
    runningCount: () => turns.size,
    runningIds: () => [...turns.keys()],
    stopAutoFix: (conversationId) => {
      autoFixStopped.add(conversationId);
    },
    isAutoFixStopped: (conversationId) => autoFixStopped.has(conversationId),
    resetAutoFix: (conversationId) => {
      autoFixStopped.delete(conversationId);
    },
    lastError: (conversationIds) => {
      let newest: { message: string; order: number } | undefined;
      for (const id of conversationIds) {
        const error = errors.get(id);
        if (
          error !== undefined &&
          (newest === undefined || error.order > newest.order)
        ) {
          newest = error;
        }
      }
      return newest?.message;
    },
    recordError: (conversationId, message) => {
      errorCount += 1;
      errors.set(conversationId, { message, order: errorCount });
    },
  };
}
