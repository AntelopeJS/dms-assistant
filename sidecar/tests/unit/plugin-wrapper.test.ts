import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensurePluginWrapper } from "../../src/skills/plugin-wrapper.js";

const FIXTURE_SKILLS = path.resolve(
  __dirname,
  "../fixtures/skills/dms-assistant",
);

describe("ensurePluginWrapper", () => {
  let base: string;

  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), "dms-assistant-wrapper-"));
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("writes a plugin manifest named after the module", async () => {
    const wrapper = await ensurePluginWrapper(
      { module: "dms-assistant", dir: FIXTURE_SKILLS },
      base,
    );
    expect(wrapper.pluginName).toBe("dms-assistant");
    const manifestRaw = await readFile(
      path.join(wrapper.pluginPath, ".claude-plugin", "plugin.json"),
      "utf8",
    );
    expect(JSON.parse(manifestRaw).name).toBe("dms-assistant");
  });

  it("links the source skills under <wrapper>/skills", async () => {
    const wrapper = await ensurePluginWrapper(
      { module: "dms-assistant", dir: FIXTURE_SKILLS },
      base,
    );
    const linked = await realpath(path.join(wrapper.pluginPath, "skills"));
    expect(linked).toBe(await realpath(FIXTURE_SKILLS));
  });

  it("is idempotent across repeated calls", async () => {
    const src = { module: "dms-assistant", dir: FIXTURE_SKILLS };
    await ensurePluginWrapper(src, base);
    const wrapper = await ensurePluginWrapper(src, base);
    const linked = await realpath(path.join(wrapper.pluginPath, "skills"));
    expect(linked).toBe(await realpath(FIXTURE_SKILLS));
  });

  it("gives two sessions that start at once the same wrapper (fails a rebuild that meets the link of another one)", async () => {
    const src = { module: "dms-assistant", dir: FIXTURE_SKILLS };
    const wrappers = await Promise.all([
      ensurePluginWrapper(src, base),
      ensurePluginWrapper(src, base),
      ensurePluginWrapper(src, base),
    ]);
    for (const { pluginPath } of wrappers) {
      expect(await realpath(path.join(pluginPath, "skills"))).toBe(
        await realpath(FIXTURE_SKILLS),
      );
    }
  });

  it("still writes a wrapper after a write of it failed (fails a queue that a failure ends)", async () => {
    const src = { module: "dms-assistant", dir: FIXTURE_SKILLS };
    const blocked = path.join(base, "plugins");
    await writeFile(blocked, "a file where the folder goes");
    await expect(ensurePluginWrapper(src, blocked)).rejects.toThrow();
    await rm(blocked);
    const { pluginPath } = await ensurePluginWrapper(src, blocked);
    expect(await realpath(path.join(pluginPath, "skills"))).toBe(
      await realpath(FIXTURE_SKILLS),
    );
  });
});
