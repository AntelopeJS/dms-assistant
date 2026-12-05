import { randomBytes } from "node:crypto";
import {
  CHATGPT_ACCESS_TOKEN_PATH,
  OPENAI_API_KEY_ENV_VAR,
  OPENAI_API_KEY_IGNORED_WARNING,
} from "../../constants/chatgpt.js";
import {
  CODEX_CATALOG_PROCESS_ID,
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
  type ProviderAvailability,
  type ProviderCatalogHost,
  type ProviderModule,
  unavailable,
} from "../types.js";
import { readAccountStatus } from "./chatgpt/credentials.js";
import { initializeCodexClient } from "./handshake.js";
import { type CodexModelOption, listCodexModels } from "./model-catalog.js";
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
 * or in another project's.
 */
function checkAvailability(): ProviderAvailability {
  const installed = readInstallVerdict();
  if (!installed.available) return installed;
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

let modelCatalog: Promise<CodexModelOption[]> | null = null;

/** Starts the app-server that reads the catalog, and stops it once it has. */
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
  }
}

/**
 * The models of Codex's own catalog, for the settings page. Read once per
 * process from a short-lived app-server: `model/list` answers without any
 * sign-in, and the catalog does not change under a running sidecar. Nothing is
 * started while the install is refused. A failed read is logged, answers no
 * models and is tried again on the next call.
 */
export function readCodexModels(
  host: ProviderCatalogHost,
  getMcpUrl: () => string,
): Promise<CodexModelOption[]> {
  if (!readInstallVerdict().available) return Promise.resolve([]);
  modelCatalog ??= readCatalogFromAppServer(host, getMcpUrl).catch(
    (error: unknown) => {
      modelCatalog = null;
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(
        `${CODEX_LOG_PREFIX} ${CODEX_MODEL_LIST_FAILED_MESSAGE} ${reason}`,
      );
      return [];
    },
  );
  return modelCatalog;
}

/** Drops what `readCodexModels` remembered, so the next call reads again. */
export function forgetCodexModels(): void {
  modelCatalog = null;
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
   * to disk, so they are not harmless.
   */
  reapOrphans: async (stateDir) => {
    warnIfApiKeySet();
    await reapOrphanCodexProcesses(stateDir);
  },
};
