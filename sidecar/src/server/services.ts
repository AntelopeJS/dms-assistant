import type { DataToolMirrors } from "./data-tool-mirrors.js";
import type { CallAudit } from "../audit/call-audit.js";
import type { CallLedger } from "../agent/call-ledger.js";
import type { ConversationModes } from "../agent/conversation-modes.js";
import type { EditTracker } from "../agent/edit-tracker.js";
import type { HeldCalls } from "../agent/held-calls.js";
import type { PermissionBus } from "../agent/permission-bus.js";
import type { QuestionBus } from "../agent/question-bus.js";
import type { AgentRunner } from "../agent/runner.js";
import type { Checkpoints } from "../checkpoints/checkpoints.js";
import type { LogsClient } from "../logs/logs-client.js";
import type { AiMcpServer } from "../mcp/types.js";
import type { ConversationStore } from "../state/conversations.js";
import type { HostState } from "../state/host-state.js";
import type { ProductionProfile } from "../state/production-profile.js";
import type { SettingsStore } from "../state/settings-store.js";
import type { SavedSession } from "../state/types.js";
import type { ChatSocketRegistry } from "./chat-socket-registry.js";
import type {
  HostSocketRegistry,
  SocketSender,
} from "./host-socket-registry.js";
import type { IdleShutdownController } from "./idle-shutdown.js";
import type { LiveTurnStore } from "./live-turns.js";
import type { MemberCredential } from "./member-credential.js";
import type { NavigationCompleter } from "./navigation-completer.js";
import type { PendingQueueStore } from "./pending-queue.js";
import type { ReloadHold } from "./reload-hold.js";
import type { Actor } from "./access.js";
import type { TurnRegistry } from "./turn-registry.js";

/** Everything the sidecar shares across connections. */
export interface SidecarServices {
  hostProjectRoot: string;
  runner: AgentRunner;
  conversationStore: ConversationStore;
  permissionBus: PermissionBus;
  questionBus: QuestionBus;
  createMcpServer: (conversationId: string) => AiMcpServer;
  /** Analyst's own server: its data tools and ask_user, nothing else. */
  createAnalystMcpServer: (conversationId: string) => AiMcpServer;
  /** Drops the conversation's MCP servers, and what their tools held. */
  forgetMcpServers: (conversationId: string) => void;
  /** Each conversation's mirror of the tools the DMS lists for the user who asks. */
  dataToolMirrors: DataToolMirrors;
  /** Core's development flag, as the backend passed it: Builder runs only then. */
  isDevelopment: boolean;
  /**
   * What the backend derived from its config in production; absent in
   * development, where the machine's own credential and the settings file rule.
   */
  profile?: ProductionProfile;
  editTracker: EditTracker;
  logsClient: LogsClient;
  moduleRoots: string[];
  hostState: HostState;
  hostSocketRegistry: HostSocketRegistry;
  chatSocketRegistry: ChatSocketRegistry;
  navigationCompleter: NavigationCompleter;
  liveTurns: LiveTurnStore;
  pendingQueue: PendingQueueStore;
  settingsStore: SettingsStore;
  conversationModes: ConversationModes;
  checkpoints: Checkpoints;
  callAudit: CallAudit;
  callLedger: CallLedger;
  heldCalls: HeldCalls;
  /** Holds the dev watcher's module reloads while a turn writes. */
  reloadHold: ReloadHold;
  turns: TurnRegistry;
  /**
   * Deletes what the providers keep on disk for a deleted conversation, given
   * the saved session it had. Never rejects.
   */
  discardSessions: (
    conversationId: string,
    saved: SavedSession | undefined,
  ) => Promise<void>;
  /**
   * The `userId` each socket's actor frame named, which a broadcast reads to
   * send each socket the conversations it may see.
   */
  viewers: WeakMap<SocketSender, string>;
  /** The actor behind each conversation's latest request: whom its turn runs as. */
  turnActors: Map<string, Actor>;
  /**
   * The credential of the socket behind each conversation's latest request,
   * or, once that socket closed, of another one its user has open.
   */
  turnCredentials: Map<string, MemberCredential>;
  /** Every open socket, oldest first. */
  connections: Set<ConnectionContext>;
}

export interface RoutingConfig extends SidecarServices {
  idleController: IdleShutdownController;
}

/** One socket's view: the shared services plus who drives it. */
export interface ConnectionContext extends SidecarServices {
  actor: Actor | null;
  credential: MemberCredential;
  /** The page this connection's own tab last reported. */
  tabPage?: { path: string; title?: string };
}
