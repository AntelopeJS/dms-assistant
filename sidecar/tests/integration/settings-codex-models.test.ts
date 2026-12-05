import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  CODEX_CATALOG_RETRY_MS,
  CODEX_HOME_DIR_NAME,
  MOCK_CODEX_VERSION_ENV,
} from "../../src/constants/codex.js";
import { forgetCodexModels } from "../../src/providers/codex/module.js";
import { createHttpServer } from "../../src/server/http.js";
import { createConversationStore } from "../../src/state/conversations.js";
import { createSettingsStore } from "../../src/state/settings-store.js";
import { createStore } from "../../src/state/store.js";
import {
  CODEX_FIXTURE,
  codexFailOn,
  readCodexTrace,
  traceCodexInto,
} from "../helpers/provider-fixtures.js";

const CLIENT_TOKEN = "settings-codex-models-credential";
const TEST_TIMEOUT_MS = 30_000;

const MOCK_MODELS = [
  {
    id: "mock-small",
    displayName: "Mock mock-small",
    description: "The mock-small model of the mock catalog.",
    efforts: [
      { effort: "low", description: "low effort" },
      { effort: "medium", description: "medium effort" },
    ],
    defaultEffort: "low",
    isDefault: true,
  },
  {
    id: "mock-large",
    displayName: "Mock mock-large",
    description: "The mock-large model of the mock catalog.",
    efforts: [
      { effort: "medium", description: "medium effort" },
      { effort: "high", description: "high effort" },
    ],
    defaultEffort: "medium",
    isDefault: false,
  },
];

const SettingsAnswer = z.looseObject({ codexModels: z.array(z.unknown()) });

/** The sidecar's HTTP server over the mock Codex, on a free port, with Codex's catalog host in `directory`. */
async function startSettingsServer(
  directory: string,
): Promise<{ port: number; stop: () => Promise<void> }> {
  const started = await createHttpServer({
    hostProjectRoot: process.cwd(),
    clientToken: CLIENT_TOKEN,
    port: 0,
    conversationStore: createConversationStore({
      store: createStore({ filePath: join(directory, "state.json") }),
    }),
    settingsStore: createSettingsStore({
      filePath: join(directory, "settings.json"),
    }),
    settingsApplier: { apply: () => {} },
    getSkillSources: () => [],
    codexCatalogHost: {
      stateDir: join(directory, ".state"),
      hostProjectRoot: directory,
      moduleRoots: [],
    },
  });
  return {
    port: started.port,
    stop: () => new Promise<void>((done) => started.server.close(() => done())),
  };
}

describe("GET /settings codexModels", () => {
  let directory: string;
  let trace: string;
  let stop: (() => Promise<void>) | undefined;
  let port = 0;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "dms-assistant-codex-models-"));
    trace = join(directory, "trace.jsonl");
    CODEX_FIXTURE.use("simple");
    traceCodexInto(trace);
    forgetCodexModels();
    const started = await startSettingsServer(directory);
    port = started.port;
    stop = started.stop;
  });

  afterEach(async () => {
    await stop?.();
    stop = undefined;
    forgetCodexModels();
    delete process.env[MOCK_CODEX_VERSION_ENV];
    CODEX_FIXTURE.reset();
    vi.useRealTimers();
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  });

  async function readSettings(): Promise<unknown[]> {
    const response = await fetch(`http://127.0.0.1:${port}/settings`, {
      headers: { Authorization: `Bearer ${CLIENT_TOKEN}` },
    });
    return SettingsAnswer.parse(await response.json()).codexModels;
  }

  function listRequests(): number {
    return readCodexTrace(trace).filter(
      (entry) => entry.method === "model/list",
    ).length;
  }

  it(
    "lists the visible models of Codex's own catalog with their efforts, and reads them once per process (fails a route that serves no catalog, one that offers a hidden model, or one that starts an app-server on every request)",
    async () => {
      expect(await readSettings()).toEqual(MOCK_MODELS);
      expect(await readSettings()).toEqual(MOCK_MODELS);
      expect(listRequests()).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "leaves nothing of the short-lived app-server behind: its home is removed once the catalog is read (fails a reader that never disposes the process it started)",
    async () => {
      await readSettings();
      const homes = await readdir(
        join(directory, ".state", CODEX_HOME_DIR_NAME),
      );
      expect(homes).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "answers an empty list without starting any app-server when the install is refused (fails a reader that spawns a binary the version gate turned away)",
    async () => {
      process.env[MOCK_CODEX_VERSION_ENV] = "1.2.3";
      expect(await readSettings()).toEqual([]);
      expect(readCodexTrace(trace)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "starts one app-server for readers that arrive while the first read is in flight (fails a reader that starts one app-server per caller)",
    async () => {
      const answers = await Promise.all([
        readSettings(),
        readSettings(),
        readSettings(),
      ]);
      expect(answers).toEqual([MOCK_MODELS, MOCK_MODELS, MOCK_MODELS]);
      expect(listRequests()).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "logs a failed read and answers an empty list, without reading again before the retry window ends, and reads again after it (fails a reader that retries on every request, or one that remembers a failure for the life of the process)",
    async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.useFakeTimers({ toFake: ["Date"] });
      codexFailOn("model/list");
      expect(await readSettings()).toEqual([]);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("model catalog"),
      );
      expect(listRequests()).toBe(1);
      delete process.env.MOCK_CODEX_FAIL_METHOD;

      vi.advanceTimersByTime(CODEX_CATALOG_RETRY_MS - 1);
      expect(await readSettings()).toEqual([]);
      expect(listRequests()).toBe(1);

      vi.advanceTimersByTime(1);
      expect(await readSettings()).toEqual(MOCK_MODELS);
      expect(listRequests()).toBe(2);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "keeps readers that arrive during a failing read on its one answer (fails a reader that starts a second app-server for them)",
    async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      codexFailOn("model/list");
      const answers = await Promise.all([readSettings(), readSettings()]);
      expect(answers).toEqual([[], []]);
      expect(listRequests()).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );
});
