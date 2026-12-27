import type { TurnCheckpoint } from "../checkpoints/checkpoints.js";
import type { JsonValue } from "../protocol/json.js";
import type { FocusBlockType } from "../protocol/messages.js";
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
  /** The user stopped the turn, possibly before the agent had it. */
  isStopped: boolean;
}

/** How the latest turn of a conversation went: no error while it runs, or when it worked. */
interface TurnOutcome {
  error?: string;
  order: number;
}

/** What the user chose to send beside the text of a request. */
interface TurnGroundingChoice {
  includePageContext?: boolean;
  focusBlock?: FocusBlockType;
}

interface BeginTurnOptions {
  conversationId: string;
  request: string;
  isAutoFix: boolean;
  asker?: ChangeSetActor;
  pagePath?: string;
  checkpoint: TurnCheckpoint;
  grounding?: TurnGroundingChoice;
}

/** The running turn of each conversation, and the auto-fix stop switches. */
export interface TurnRegistry {
  begin(options: BeginTurnOptions): ActiveTurn;
  get(conversationId: string): ActiveTurn | undefined;
  end(conversationId: string): void;
  isRunning(conversationId: string): boolean;
  runningCount(): number;
  runningIds(): string[];
  /** What the conversation's latest request was sent with, for its retry. */
  lastGrounding(conversationId: string): TurnGroundingChoice;
  /** stop_autofix: the remaining auto-fix attempts of the chat are skipped. */
  stopAutoFix(conversationId: string): void;
  isAutoFixStopped(conversationId: string): boolean;
  resetAutoFix(conversationId: string): void;
  /** What the newest turn among `conversationIds` failed with, or none when it did not fail. */
  lastError(conversationIds: Iterable<string>): string | undefined;
  recordError(conversationId: string, message: string): void;
  /**
   * The sidecar shuts down: no queued follow-up, typecheck or auto-fix starts
   * from now on. Resolves once no turn runs, each having recorded its change
   * set.
   */
  close(): Promise<void>;
  isClosed(): boolean;
}

export function createTurnRegistry(): TurnRegistry {
  const turns = new Map<string, ActiveTurn>();
  const autoFixStopped = new Set<string>();
  const groundings = new Map<string, TurnGroundingChoice>();
  let turnCount = 0;
  let isClosed = false;
  let settleClosing = (): void => {};
  const outcomes = new Map<string, TurnOutcome>();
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
        isStopped: false,
      };
      turns.set(options.conversationId, turn);
      if (!options.isAutoFix) {
        groundings.set(options.conversationId, options.grounding ?? {});
      }
      turnCount += 1;
      outcomes.set(options.conversationId, { order: turnCount });
      return turn;
    },
    get: (conversationId) => turns.get(conversationId),
    end: (conversationId) => {
      turns.delete(conversationId);
      if (turns.size === 0) settleClosing();
    },
    isRunning: (conversationId) => turns.has(conversationId),
    runningCount: () => turns.size,
    runningIds: () => [...turns.keys()],
    lastGrounding: (conversationId) => groundings.get(conversationId) ?? {},
    stopAutoFix: (conversationId) => {
      autoFixStopped.add(conversationId);
    },
    isAutoFixStopped: (conversationId) =>
      isClosed || autoFixStopped.has(conversationId),
    resetAutoFix: (conversationId) => {
      autoFixStopped.delete(conversationId);
    },
    lastError: (conversationIds) => {
      let newest: TurnOutcome | undefined;
      for (const id of conversationIds) {
        const outcome = outcomes.get(id);
        if (
          outcome !== undefined &&
          (newest === undefined || outcome.order > newest.order)
        ) {
          newest = outcome;
        }
      }
      return newest?.error;
    },
    recordError: (conversationId, message) => {
      turnCount += 1;
      outcomes.set(conversationId, { error: message, order: turnCount });
    },
    close: () => {
      isClosed = true;
      if (turns.size === 0) return Promise.resolve();
      return new Promise((resolve) => {
        settleClosing = resolve;
      });
    },
    isClosed: () => isClosed,
  };
}
