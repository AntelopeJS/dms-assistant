/**
 * JSON-RPC version stamped on every frame. This module is standalone on
 * purpose: a fake binary shares nothing with the sidecar, exactly like the real
 * one. Every protocol string here is what the dumps show.
 */
export const JSONRPC_VERSION = "2.0";
export const LINE_SEPARATOR = "\n";

export const SCRIPT_ENV_VAR = "MOCK_CODEX_SCRIPT";
/** Between two script paths: a path may hold a comma, but no line break. */
export const SCRIPT_SEPARATOR = "\n";
export const TRACE_ENV_VAR = "MOCK_CODEX_TRACE";
export const DELAY_ENV_VAR = "MOCK_CODEX_DELAY_MS";
/** The model a resumed thread answers with: the one of its last turn. */
export const RESUMED_MODEL_ENV_VAR = "MOCK_CODEX_RESUMED_MODEL";
export const VERSION_ENV_VAR = "MOCK_CODEX_VERSION";
export const MCP_TOKEN_ENV_VAR = "DMS_ASSISTANT_MCP_TOKEN";
export const CODEX_HOME_ENV_VAR = "CODEX_HOME";

/**
 * How the app-server takes a SIGTERM. Unset or "die", it dies on the spot, which
 * is what the real one does. "linger" keeps writing into its home for a while
 * and then exits; "ignore" keeps writing until it is killed.
 */
export const ON_SIGTERM_ENV_VAR = "MOCK_CODEX_ON_SIGTERM";
export const LINGER_ON_SIGTERM = "linger";
export const IGNORE_SIGTERM = "ignore";
export const LINGER_MS = 300;
export const HOME_WRITE_INTERVAL_MS = 10;
export const HOME_WRITE_PREFIX = "written-after-sigterm-";

/** A client request method the fake binary answers with an error. */
export const FAIL_METHOD_ENV_VAR = "MOCK_CODEX_FAIL_METHOD";
export const REFUSED_ERROR_CODE = -32603;
export const REFUSED_MESSAGE_PREFIX = "mock-codex refused";

/**
 * Where the fake binary writes the pid of the long-running command it starts on
 * every turn, the way a turn leaves a shell running. Unset, it starts none.
 */
export const GRANDCHILD_PID_FILE_ENV_VAR = "MOCK_CODEX_GRANDCHILD_PID_FILE";
export const GRANDCHILD_COMMAND = "sleep";
export const GRANDCHILD_ARGS = ["600"];

export const ENV_DUMP_FILE_ENV_VAR = "MOCK_CODEX_ENV_DUMP_FILE";

export const DEFAULT_VERSION = "9999.0.0";
export const VERSION_ARGUMENT = "--version";
export const VERSION_PREFIX = "codex-cli ";
export const APP_SERVER_COMMAND = "app-server";
export const DEBUG_COMMAND = "debug";
export const DEBUG_MODELS_COMMAND = "models";

/**
 * What `codex debug models` prints: one model with every key that forces a
 * built-in tool on, as the real catalog's default model has them.
 */
export const DEBUG_MODEL_CATALOG = {
  models: [
    {
      slug: "mock-model",
      display_name: "Mock model",
      tool_mode: "code_mode_only",
      apply_patch_tool_type: "freeform",
      web_search_tool_type: "text_and_image",
      multi_agent_version: "v2",
      experimental_supported_tools: ["clock"],
      supports_search_tool: true,
    },
  ],
};
export const DEFAULT_DELAY_MS = 5;

export const DIRECTION_IN = "in";
export const DIRECTION_OUT = "out";

export const THREAD_START_METHOD = "thread/start";
export const THREAD_RESUME_METHOD = "thread/resume";
export const TURN_START_METHOD = "turn/start";
export const TURN_INTERRUPT_METHOD = "turn/interrupt";
export const TURN_STARTED_METHOD = "turn/started";
export const TURN_COMPLETED_METHOD = "turn/completed";
export const ITEM_COMPLETED_METHOD = "item/completed";
export const MCP_TOOL_CALL_ITEM = "mcpToolCall";

/**
 * Not an app-server frame: a script line that makes the fake binary die where
 * it stands, the way a crashed app-server leaves a turn in flight.
 */
export const EXIT_DIRECTIVE_METHOD = "mock/exit";

export const INTERRUPTED_TURN_STATUS = "interrupted";
export const COMPLETED_ITEM_STATUS = "completed";
export const FAILED_ITEM_STATUS = "failed";

export const MCP_CONFIG_URL_PATTERN = /^url\s*=\s*"(.+)"$/m;
export const CONFIG_FILE_NAME = "config.toml";

export const MCP_CLIENT_NAME = "mock-codex";
export const MCP_CLIENT_VERSION = "0.0.1";
export const AUTHORIZATION_HEADER = "Authorization";
export const BEARER_PREFIX = "Bearer ";

const SAFE_MODE_SKILL_INDEX = {
  data: [
    {
      cwd: "/srv/app",
      skills: [
        {
          name: "dms-builder-mcp",
          description: "Build through the Builder tools.",
          path: "/srv/app/node_modules/@antelopejs/dms/skills/dms-builder-mcp/SKILL.md",
          scope: "user",
          enabled: true,
          pluginId: null,
        },
      ],
      errors: [],
    },
  ],
};

/**
 * @param {string} id
 * @param {{ efforts: string[], defaultEffort: string, isDefault: boolean, hidden: boolean }} entry
 */
function catalogModel(id, entry) {
  return {
    id,
    model: id,
    displayName: `Mock ${id}`,
    description: `The ${id} model of the mock catalog.`,
    hidden: entry.hidden,
    supportedReasoningEfforts: entry.efforts.map((effort) => ({
      reasoningEffort: effort,
      description: `${effort} effort`,
    })),
    defaultReasoningEffort: entry.defaultEffort,
    isDefault: entry.isDefault,
  };
}

/**
 * A small fixed model catalog: a default model with two efforts, a model with
 * two others, and a hidden one a picker must not offer.
 */
export const MODEL_CATALOG = {
  data: [
    catalogModel("mock-small", {
      efforts: ["low", "medium"],
      defaultEffort: "low",
      isDefault: true,
      hidden: false,
    }),
    catalogModel("mock-large", {
      efforts: ["medium", "high"],
      defaultEffort: "medium",
      isDefault: false,
      hidden: false,
    }),
    catalogModel("mock-hidden", {
      efforts: ["low"],
      defaultEffort: "low",
      isDefault: false,
      hidden: true,
    }),
  ],
  nextCursor: null,
};

/**
 * Answers for calls the loaded dump does not cover. Anything the dump does
 * answer is replayed from it instead.
 *
 * @type {Record<string, unknown>}
 */
export const FALLBACK_RESULTS = {
  initialize: {
    userAgent: "mock-codex",
    platformFamily: "unix",
    platformOs: "linux",
  },
  "thread/start": { thread: { id: "mock-thread" }, model: "mock-small" },
  "model/list": MODEL_CATALOG,
  "skills/list": SAFE_MODE_SKILL_INDEX,
};
export const EMPTY_RESULT = {};
