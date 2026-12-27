import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSettingsStore } from "../../src/state/settings-store.js";

const ROUNDS = 50;
const LONGER = "a-model-name-longer-than-the-one-saved-next";
const LAST = "short";

describe("settings saved twice in a row", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "dms-assistant-settings-"));
  });

  afterEach(() => rm(directory, { recursive: true, force: true }));

  it("are read back as the last save after a restart (fails a store whose writes overlap, which leaves a file no start can read, or the older save)", async () => {
    const readBack: string[] = [];
    for (let round = 0; round < ROUNDS; round += 1) {
      const filePath = join(directory, `settings-${round}.json`);
      const store = createSettingsStore({ filePath });
      store.set({ ...store.get(), claudeModel: LONGER });
      store.set({ ...store.get(), claudeModel: LAST });
      await store.flush();
      const restarted = createSettingsStore({ filePath });
      await restarted.load();
      readBack.push(restarted.get().claudeModel);
    }
    expect(readBack.filter((model) => model !== LAST)).toEqual([]);
  });
});
