import { randomBytes } from "node:crypto";
import { memberCodexTokens } from "./chatgpt/member-tokens.js";
import {
  CHATGPT_ACCESS_TOKEN_PATH,
  OPENAI_API_KEY_ENV_VAR,
  OPENAI_API_KEY_IGNORED_WARNING,
} from "../../constants/chatgpt.js";
import {
  CODEX_CATALOG_PROCESS_ID,
  CODEX_CATALOG_RETRY_MS,
  CODEX_CATALOG_TOKEN_BYTES,
  CODEX_LOG_PREFIX,
  CODEX_MODEL_LIST_FAILED_MESSAGE,
  CODEX_UNEXPECTED_REQUEST_MESSAGE,
  MOCK_CODEX_FLAG_ENABLED,
  MOCK_CODEX_FLAG_ENV,
} from "../../constants/codex.js";
import { PROVIDER_UNAVAILABLE_REASONS } from "../../constants/providers.js";
import {
  AVAILABLE,
  type AvailabilityContext,
  type ProviderAvailability,
  type ProviderCatalogHost,
  type ProviderModule,
  unavailable,
} from "../types.js";
import { readAccountStatus } from "./chatgpt/credentials.js";
import { initializeCodexClient } from "./handshake.js";
import { type CodexModelOption, listCodexModels } from "./model-catalog.js";
import { removeCodexHome } from "./home.js";
import { reapOrphanCodexProcesses, spawnCodexProcess } from "./process.js";
import { createCodexProvider } from "./provider.js";
import {
  describeVersionMismatch,
  isCodexInstallationUsable,
  isVersionGateWaived,
  resolveCodexInstallation,
} from "./resolve-binary.js";

/**
 * The binary is spawned to read its version, so the verdict is computed once per
 * process: neither the installed extension nor the binary changes under a
 * running sidecar. The mock binary does change between tests, so it is resolved
 * every time instead.
 */
let installVerdict: ProviderAvailability | null = null;

/**
 * Resolves the installation and checks its version. A waived version gate is
 * logged rather than silent: the drift is real, and the log is the only place
 * it is still said out loud.
 */
function computeInstallVerdict(): ProviderAvailability {
  const installation = resolveCodexInstallation();
  if (installation === undefined) {
    return unavailable(PROVIDER_UNAVAILABLE_REASONS.CODEX_CLI_MISSING);
  }
  if (!isCodexInstallationUsable(installation)) {
    return unavailable(describeVersionMismatch(installation));
  }
  if (isVersionGateWaived()) {
    console.warn(
      `${CODEX_LOG_PREFIX} ${describeVersionMismatch(installation)}`,
    );
  }
  return AVAILABLE;
}

function isMockCodex(): boolean {
  return process.env[MOCK_CODEX_FLAG_ENV] === MOCK_CODEX_FLAG_ENABLED;
}

function readInstallVerdict(): ProviderAvailability {
  if (isMockCodex()) return computeInstallVerdict();
  installVerdict ??= computeInstallVerdict();
  return installVerdict;
}

/**
 * The install verdict, then the account status. The account status is read
 * every time: signing in or out happens while the sidecar runs, in this sidecar
 * or in another project's. It is not asked for when members bring their own.
 */
function checkAvailability(context: AvailabilityContext): ProviderAvailability {
  const installed = readInstallVerdict();
  if (!installed.available || context.isMemberSubscription === true) {
    return installed;
  }
  if (!readAccountStatus().isSignedIn) {
    return unavailable(
      PROVIDER_UNAVAILABLE_REASONS.CODEX_NOT_SIGNED_IN,
      "codex_not_signed_in",
    );
  }
  return AVAILABLE;
}

/**
 * Codex used to run on OPENAI_API_KEY. A key still set would otherwise suggest
 * it is being billed; said once per sidecar start, in the log only.
 */
function warnIfApiKeySet(): void {
  if (process.env[OPENAI_API_KEY_ENV_VAR] === undefined) return;
  console.warn(`${CODEX_LOG_PREFIX} ${OPENAI_API_KEY_IGNORED_WARNING}`);
}

/** One read of the catalog: its answer, and when a later call may read again. */
interface CatalogRead {
  models: Promise<CodexModelOption[]>;
  retryAt: number;
}

let catalogRead: CatalogRead | null = null;

/**
 * Starts the app-server that reads the catalog, and stops it once it has. Its
 * home holds no thread to resume, only a copy of the project's instructions,
 * so it goes with the app-server.
 */
async function readCatalogFromAppServer(
  host: ProviderCatalogHost,
  getMcpUrl: () => string,
): Promise<CodexModelOption[]> {
  const installation = resolveCodexInstallation();
  if (installation === undefined) return [];
  const mcpUrl = getMcpUrl();
  const appServer = await spawnCodexProcess({
    conversationId: CODEX_CATALOG_PROCESS_ID,
    stateDir: host.stateDir,
    installation,
    mcpUrl,
    mcpToken: randomBytes(CODEX_CATALOG_TOKEN_BYTES).toString("hex"),
    hostProjectRoot: host.hostProjectRoot,
    moduleRoots: host.moduleRoots,
    skillRoots: [],
    dmsAccess: "safe",
    accessTokenUrl: new URL(CHATGPT_ACCESS_TOKEN_PATH, mcpUrl).toString(),
    handlers: {
      onNotification: () => {},
      onServerRequest: () =>
        Promise.reject(new Error(CODEX_UNEXPECTED_REQUEST_MESSAGE)),
    },
  });
  try {
    await initializeCodexClient(appServer.client);
    return await listCodexModels(appServer.client);
  } finally {
    await appServer.dispose();
    await removeCodexHome(host.stateDir, CODEX_CATALOG_PROCESS_ID);
  }
}

function startCatalogRead(
  host: ProviderCatalogHost,
  getMcpUrl: () => string,
): CatalogRead {
  const read: CatalogRead = {
    models: Promise.resolve([]),
    retryAt: Number.POSITIVE_INFINITY,
  };
  read.models = readCatalogFromAppServer(host, getMcpUrl).catch(
    (error: unknown) => {
      read.retryAt = Date.now() + CODEX_CATALOG_RETRY_MS;
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(
        `${CODEX_LOG_PREFIX} ${CODEX_MODEL_LIST_FAILED_MESSAGE} ${reason}`,
      );
      return [];
    },
  );
  return read;
}

/**
 * The models of Codex's own catalog, for the settings page. Read once per
 * process from a short-lived app-server: `model/list` answers without any
 * sign-in, and the catalog does not change under a running sidecar. Callers
 * that arrive during a read share it, and nothing is started while the
 * install is refused. A failed read is logged and answers no models; it is
 * tried again by the first call after `CODEX_CATALOG_RETRY_MS`, not before,
 * because each read starts an app-server and the settings page asks on every
 * field it saves.
 */
export function readCodexModels(
  host: ProviderCatalogHost,
  getMcpUrl: () => string,
): Promise<CodexModelOption[]> {
  if (!readInstallVerdict().available) return Promise.resolve([]);
  if (catalogRead === null || Date.now() >= catalogRead.retryAt) {
    catalogRead = startCatalogRead(host, getMcpUrl);
  }
  return catalogRead.models;
}

/** Drops what `readCodexModels` remembered, so the next call reads again. */
export function forgetCodexModels(): void {
  catalogRead = null;
}

export const codexModule: ProviderModule = {
  name: "codex",
  create: (options, runtime) =>
    createCodexProvider({
      ...options,
      stateDir: runtime.stateDir,
      mcpHttpRegistry: runtime.mcpHttpRegistry,
      getMcpUrl: runtime.getMcpUrl,
      createMcpDeps: runtime.createMcpDeps,
    }),
  checkAvailability,
  /**
   * Each orphan is a Rust process still holding a model connection and writing
   * to disk, so they are not harmless. The homes of the conversations that
   * saved a Codex thread stay: they hold the thread.
   */
  reapOrphans: async (stateDir, resumable) => {
    warnIfApiKeySet();
    await reapOrphanCodexProcesses(stateDir, resumable);
  },
  /**
   * The home is keyed by the conversation, so it goes whatever the saved
   * session is: a conversation that moved to Claude may still have one left.
   */
  discardSession: async (stateDir, conversationId) => {
    memberCodexTokens.forget(conversationId);
    await removeCodexHome(stateDir, conversationId);
  },
};
