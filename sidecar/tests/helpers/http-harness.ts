import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHttpServer } from "../../src/server/http.js";
import { createConversationStore } from "../../src/state/conversations.js";
import type { ProductionProfile } from "../../src/state/production-profile.js";
import {
  createSettingsStore,
  type SettingsStore,
} from "../../src/state/settings-store.js";
import { createStore } from "../../src/state/store.js";

export interface HttpHarnessOptions {
  tmpPrefix: string;
  clientToken: string;
  directory?: string;
  hostProjectRoot?: string;
  productionProfile?: ProductionProfile;
}

export interface HttpHarness {
  base: string;
  settingsStore: SettingsStore;
  close: () => Promise<void>;
}

/** Settings-backed HTTP-only sidecar server for route integration tests. */
export async function startHttpHarness(
  options: HttpHarnessOptions,
): Promise<HttpHarness> {
  const ownsDirectory = options.directory === undefined;
  const directory =
    options.directory ?? (await mkdtemp(join(tmpdir(), options.tmpPrefix)));
  const conversationStore = createConversationStore({
    store: createStore({ filePath: join(directory, "state.json") }),
  });
  const settingsStore = createSettingsStore({
    filePath: join(directory, "settings.json"),
    profile: options.productionProfile,
  });
  await settingsStore.load();
  const { server, port } = await createHttpServer({
    hostProjectRoot: options.hostProjectRoot ?? process.cwd(),
    clientToken: options.clientToken,
    port: 0,
    conversationStore,
    settingsStore,
    settingsApplier: { apply: (next) => settingsStore.set(next) },
    productionProfile: options.productionProfile,
  });
  return {
    base: `http://127.0.0.1:${port}`,
    settingsStore,
    close: async () => {
      await new Promise<void>((done) => server.close(() => done()));
      if (ownsDirectory) {
        await rm(directory, { recursive: true, force: true, maxRetries: 5 });
      }
    },
  };
}
