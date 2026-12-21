import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  QuestionAnswers,
  QuestionRequest,
} from "../agent/question-bus.js";
import type { MCP_SERVER_TYPE_SDK } from "../constants/mcp.js";
import type { ImportsScanner } from "../pages/imports-scanner.js";
import type { RegistryClient } from "../pages/registry-client.js";
import type { AnyServerEventType } from "../protocol/events.js";
import type { MemberTokenScope } from "../protocol/messages.js";
import type { LandingWait } from "../server/navigation-completer.js";
import type { SkillCatalogItem } from "../skills/build-catalog.js";
import type { CurrentPage } from "../state/host-state.js";
import type { DmsDataClient } from "./dms-data-client.js";
import type { DataToolMirror } from "./tools/data-mirror.js";

/** Deps shared by every conversation's MCP server. Assembled once at startup. */
export interface AiMcpServerStaticDeps {
  registry: RegistryClient;
  scanner: ImportsScanner;
  hostProjectRoot: string;
  /** Relays Analyst's data tools to the DMS's `/dms/mcp`. */
  dmsData: DmsDataClient;
}

/**
 * The MCP server is built per conversation so conversation-scoped tools (ask_user)
 * can route to the right chat — the SDK does not pass our conversationId to tool
 * handlers, so we bind it here at construction instead.
 */
export interface AiMcpServerDeps extends AiMcpServerStaticDeps {
  conversationId: string;
  /** The page the conversation owner's dashboard shows. */
  getCurrentPage: () => CurrentPage;
  sendToHost: (event: AnyServerEventType) => void;
  /** Waits for the conversation owner's host to land on a page. */
  waitForLanding: LandingWait;
  requestQuestion: (req: QuestionRequest) => Promise<QuestionAnswers>;
  /** Who asked for the conversation's running turn: whom Analyst's data tools read as. */
  currentAsker?: () => TurnAsker | undefined;
  /** The DMS's member tools an Analyst server serves, as `/dms/mcp` lists them. */
  dataTools?: DataToolMirror;
  /**
   * The skills the `load_skill` tool serves. Set only for an agent that has no
   * skills mechanism the sidecar trusts; the tool is absent otherwise.
   */
  skills?: readonly SkillCatalogItem[];
}

/** The signed-in user a turn runs for, as the backend bridge named them. */
export interface TurnAsker {
  userId: string;
  tenantId: string;
  /** The member token the backend issued for this user's data reads, when it has one. */
  memberToken?: string;
  /** The widest scope the turn may act with: `read` serves it only the DMS's read-only tools. */
  maxScope?: MemberTokenScope;
}

/**
 * The in-process server handed to the Claude SDK. Described locally with the MCP
 * SDK's own server type, so the MCP layer carries no provider type and the
 * Claude binding accepts it as its SDK server config.
 */
export interface AiMcpServer {
  type: typeof MCP_SERVER_TYPE_SDK;
  name: string;
  instance: McpServer;
}
