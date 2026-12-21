const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { mkdir, rm, writeFile } = require("node:fs/promises");
const Module = require("node:module");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { z } = require("zod");
const { CROSS_INSTANCE } = require("@antelopejs/interface-database");
const decorators = require("@antelopejs/interface-database-decorators");
const { Hook, RegisterHook } = require("@antelopejs/interface-dms/hooks");
const {
  assertUserDataContract,
} = require("@antelopejs/interface-dms/user-data-contract");
const {
  stopLaunchedSidecar,
  untilFileHolds,
} = require("./helpers/sidecar-process.cjs");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist") + path.sep;
/** The entry and what `construct` imports: every file whose decorators register. */
const CONSTRUCT_GRAPH = [
  "index.js",
  "db/index.js",
  "prompts/notifications.js",
  "pages/index.js",
  "routes/index.js",
];

const SANDBOX = mkdtempSync(path.join(tmpdir(), "dms-assistant-user-data-"));
const PROJECT = path.join(SANDBOX, "project");
/** The sidecar's state: conversations and their transcripts, change sets, checkpoints, agent sessions, its log. */
const SIDECAR_STATE = path.join(
  PROJECT,
  "node_modules",
  ".cache",
  "dms-assistant",
);
const CLAUDE_CONFIG = path.join(SANDBOX, "claude");
/** The Claude CLI's session transcripts, under the `CLAUDE_CONFIG_DIR` the sidecar inherits. */
const CLAUDE_TRANSCRIPTS = path.join(CLAUDE_CONFIG, "projects");

/** The scripted Claude turn, one Edit of `src/pages/home.vue`. */
const MOCK_CLAUDE_SCRIPT = path.join(
  ROOT,
  "sidecar/tests/fixtures/mock-claude/scripts/edit-file.json",
);
/** Lets the built sidecar load that TypeScript mock in place of the agent SDK. */
const MOCK_CLAUDE_HOOKS = path.join(
  ROOT,
  "e2e/journeys/chat/mock-claude-hooks.mjs",
);
const EDITED_FILE = path.join(PROJECT, "src/pages/home.vue");
const TURN_TIMEOUT_MS = 60_000;
const WAIT_STEP_MS = 25;

const RequireMethod = z.instanceof(Function);
const FrameSchema = z.looseObject({ type: z.string() });
const ReadySchema = z.object({ connectionId: z.string() });

/**
 * Seeds the module cache with the core's logging and runtime, which the
 * module reads outside the core: its logs go nowhere and the project runs in
 * development from the sandbox. It runs before any file of `dist` loads, since
 * a file loaded earlier keeps the real ones, which never answer outside the core.
 */
function stubCore() {
  const stubs = {
    "@antelopejs/interface-core/logging": {
      Logging: { Info() {}, Warn() {}, Error() {} },
    },
    "@antelopejs/interface-core/runtime": {
      GetRuntimeInfo: async () => ({
        dev: true,
        projectPath: PROJECT,
        env: "default",
      }),
    },
  };
  for (const [request, exports] of Object.entries(stubs)) {
    const filename = require.resolve(request);
    const stub = new Module(filename);
    stub.filename = filename;
    stub.exports = exports;
    stub.loaded = true;
    require.cache[filename] = stub;
  }
}

/**
 * Loads the module's construct-time graph and returns each table class its own
 * files register with `@RegisterTable`; the DMS tables it imports are not its.
 *
 * @returns {(typeof decorators.Table)[]} The module's tables.
 */
function loadModuleTables() {
  /** @type {(typeof decorators.Table)[]} */
  const tables = [];
  const recording = {
    ...decorators,
    /** @type {typeof decorators.RegisterTable} */
    RegisterTable: (tableName, schemaName) => {
      const register = decorators.RegisterTable(tableName, schemaName);
      return (table) => {
        tables.push(table);
        register(table);
      };
    },
  };
  const originalRequire = RequireMethod.parse(
    Object.getOwnPropertyDescriptor(Module.prototype, "require")?.value,
  );
  /**
   * @this {Module}
   * @param {string} request - The specifier being required.
   * @returns {unknown} The recording decorators for the module's own files, else the real module.
   */
  Module.prototype.require = function (request) {
    return request === "@antelopejs/interface-database-decorators" &&
      this.filename.startsWith(DIST)
      ? recording
      : originalRequire.call(this, request);
  };
  try {
    for (const file of CONSTRUCT_GRAPH) require(DIST + file);
  } finally {
    Module.prototype.require = originalRequire;
  }
  return tables;
}

stubCore();
const tables = loadModuleTables();
const { fakeContext, parseEvents } = require("./helpers/channels.cjs");
const { eraseDeletedUser } = require("../dist/assistant/user-deleted.js");
const {
  setPromptStorePort,
  setTenantIdsPort,
} = require("../dist/prompts/store.js");
const { createPromptService } = require("../dist/prompts/service.js");
const {
  startSavedPrompts,
  stopSavedPrompts,
} = require("../dist/prompts/lifecycle.js");
const { memoryPromptStore } = require("./helpers/prompt-store.cjs");
const { spawnSidecar } = require("../dist/lifecycle/spawn-sidecar.js");
const { closeAllBridges } = require("../dist/channels/registry.js");
const { CHANNEL_STATUS } = require("../dist/constants/channels.js");
const {
  openChannel,
  postChannelMessage,
} = require("../dist/channels/channel-service.js");

/**
 * Resolves with what `read` returns once it is not undefined.
 *
 * @template T
 * @param {() => T | undefined} read
 * @param {string} label - What is awaited, for the timeout's message.
 * @returns {Promise<T>}
 */
async function until(read, label) {
  const deadline = Date.now() + TURN_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
  }
  assert.fail(`timed out waiting for ${label}`);
}

/**
 * Opens the chat stream of `actor` through the module's channel service, on
 * the sidecar the module launched, as the dashboard does for a signed-in user.
 *
 * @param {import("../dist/channels/bridge.js").ChannelActor} actor
 */
async function openChat(actor) {
  const { ctx, output, capture, leave } = fakeContext();
  assert.equal(await openChannel(ctx, actor), undefined);
  capture();
  const ready = await until(() => parseEvents(output.text)[0], "the stream");
  assert.equal(ready.name, "ready");
  const { connectionId } = ReadySchema.parse(JSON.parse(ready.data));
  return {
    leave,
    /** @param {Record<string, unknown>} frame */
    async send(frame) {
      const result = await postChannelMessage(
        connectionId,
        actor.userId,
        Buffer.from(JSON.stringify(frame)),
      );
      assert.equal(result.getStatus(), CHANNEL_STATUS.ACCEPTED);
    },
    /** @param {string} type */
    receive(type) {
      return until(
        () =>
          parseEvents(output.text)
            .filter(({ name }) => name === "message")
            .map(({ data }) => FrameSchema.parse(JSON.parse(data)))
            .find((frame) => frame.type === type),
        `a ${type} frame`,
      );
    },
  };
}

/**
 * Has the person ask for an edit and allow it, so the sidecar keeps what it
 * keeps about a user: the conversation they own with its transcript, and the
 * change set that names who asked for it.
 *
 * @param {import("@antelopejs/interface-dms/user-data-contract").UserDataSubject} subject
 */
async function askForAnEdit({ userId, email, tenantId }) {
  const chat = await openChat({
    userId,
    name: email,
    tenantId,
    isOwner: true,
    modes: ["builder", "analyst"],
  });
  const conversationId = "conv-user-data-contract";
  await chat.send({ type: "hello", role: "chat", conversationId });
  await chat.send({
    type: "set_conversation_mode",
    conversationId,
    mode: "normal",
  });
  await chat.send({
    type: "user_message",
    conversationId,
    content: "Say hello to the world",
  });
  const { requestId } = await chat.receive("permission_request");
  await writeFile(EDITED_FILE, "<p>Hello world</p>\n");
  await chat.send({
    type: "permission_response",
    conversationId,
    requestId,
    decision: "allow_once",
  });
  await chat.receive("change_set");
  await untilFileHolds(
    path.join(SIDECAR_STATE, "state.json"),
    userId,
    TURN_TIMEOUT_MS,
  );
  chat.leave();
}

/** @type {Map<string, ReturnType<typeof memoryPromptStore>>} */
const tenantPrompts = new Map();

/**
 * The saved prompts of each tenant, in memory: this test runs without a
 * database, so the module's stores and the scan of its tables read the same
 * rows. The scheduler's lease keeps no row here: its holder is an instance id.
 */
function backTablesInMemory() {
  setPromptStorePort((tenantId) => {
    const store = tenantPrompts.get(tenantId) ?? memoryPromptStore();
    tenantPrompts.set(tenantId, store);
    return store;
  });
  setTenantIdsPort(async () => [...tenantPrompts.keys()]);
  /** @param {string} target */
  const savedPromptRows = (target) =>
    [...tenantPrompts.entries()]
      .filter(([tenantId]) => target === CROSS_INSTANCE || tenantId === target)
      .flatMap(([, store]) => [...store.rows.values()]);
  /** @type {Map<string, (target: string) => unknown[]>} */
  const rowsOf = new Map([
    ["SavedPrompt", savedPromptRows],
    ["PromptSchedulerLease", () => []],
  ]);
  for (const table of tables) {
    const read = rowsOf.get(table.name);
    assert.ok(read, `no rows back ${table.name}`);
    Object.defineProperty(table, "table", {
      value: (/** @type {string} */ target) => ({
        run: async () => read(target),
      }),
    });
  }
}

/**
 * Saves a scheduled prompt as the person, through the module's prompt service,
 * as the Prompts page does.
 *
 * @param {import("@antelopejs/interface-dms/user-data-contract").UserDataSubject} subject
 */
async function saveAScheduledPrompt({ userId, tenantId }) {
  await createPromptService().create(
    { userId, tenantId, timeZone: "Europe/Paris" },
    {
      name: "Weekly sales",
      text: "Sum the week's sales by region.",
      schedule: { frequency: "weekly", time: "09:00", weekday: 1 },
    },
  );
}

after(async () => {
  await stopSavedPrompts();
  setPromptStorePort(undefined);
  setTenantIdsPort(undefined);
  closeAllBridges();
  await stopLaunchedSidecar(SIDECAR_STATE);
  process.chdir(ROOT);
  await rm(SANDBOX, { recursive: true, force: true });
});

void test(
  "erases what it keeps about a user on Hook.USER_DELETED and exports its tenant rows: userData \"erased\" over its tables, the sidecar's state folder and the Claude transcripts; fails a module that registers a table this test does not back, a USER_DELETED handler that leaves the user's saved prompts, conversations or change sets, or an export that leaves out a saved prompt",
  { timeout: 2 * TURN_TIMEOUT_MS },
  async () => {
    assert.deepEqual(
      tables.map((table) => table.name),
      ["PromptSchedulerLease", "SavedPrompt"],
      "The module registers a table this test does not back in memory, and it runs without a database to scan it.",
    );
    backTablesInMemory();
    await mkdir(path.dirname(EDITED_FILE), { recursive: true });
    await writeFile(EDITED_FILE, "<p>Hello</p>\n");
    Object.assign(process.env, {
      MOCK_CLAUDE: "1",
      MOCK_CLAUDE_SCRIPT,
      CLAUDE_CONFIG_DIR: CLAUDE_CONFIG,
      NODE_OPTIONS: [
        process.env.NODE_OPTIONS,
        `--import=${pathToFileURL(MOCK_CLAUDE_HOOKS).href}`,
      ]
        .filter(Boolean)
        .join(" "),
    });
    process.chdir(PROJECT);
    await spawnSidecar({ hostProjectRoot: PROJECT, isDevelopment: true });
    RegisterHook(Hook.USER_DELETED, eraseDeletedUser);
    startSavedPrompts();
    await assertUserDataContract({
      userData: "erased",
      tables,
      files: [SIDECAR_STATE, CLAUDE_TRANSCRIPTS],
      store: async (subject) => {
        await saveAScheduledPrompt(subject);
        await askForAnEdit(subject);
      },
    });
  },
);
