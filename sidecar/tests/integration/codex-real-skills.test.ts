import { mkdir, mkdtemp, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveCodexInstallation } from "../../src/providers/codex/resolve-binary.js";
import { removeCodexFolder } from "../helpers/codex-home.js";
import {
  openRealCodexRun,
  type RealCodexRun,
} from "../helpers/real-codex-harness.js";
import { writeSkill } from "../helpers/skill-folders.js";

const TEST_TIMEOUT_MS = 60_000;
const SKILLS = [
  "own",
  "linked",
  "nested",
  "agents-local",
  "home-local",
] as const;

/** Codex asks Windows itself for the home folder, so no variable moves its `.agents` folder there. */
const AGENTS_FOLDER_SKILLS =
  process.platform === "win32" ? [] : ["agents-local"];

const installation = resolveCodexInstallation();

describe.skipIf(installation === undefined)(
  "the skills the real Codex shows its model",
  () => {
    let folder: string;
    let project: string;
    let run: RealCodexRun | undefined;

    beforeEach(async () => {
      folder = await mkdtemp(join(tmpdir(), "dms-assistant-codex-skills-"));
      project = join(folder, "project");
      const elsewhere = join(folder, "elsewhere");
      for (const name of SKILLS.slice(1)) {
        await writeSkill(join(elsewhere, name), name);
      }
      const skills = join(folder, "store", "shop", "skills");
      await writeSkill(join(skills, "own"), "own");
      await symlink(join(elsewhere, "linked"), join(skills, "linked"), "dir");
      await mkdir(join(skills, "group"));
      await symlink(
        join(elsewhere, "nested"),
        join(skills, "group", "nested"),
        "dir",
      );
      await mkdir(join(project, "node_modules"), { recursive: true });
      await symlink(
        join(folder, "store", "shop"),
        join(project, "node_modules", "shop"),
        "dir",
      );
      const agentsSkills = join(folder, "home", ".agents", "skills");
      const homeSkills = join(folder, "home", ".claude", "skills");
      await mkdir(agentsSkills, { recursive: true });
      await mkdir(homeSkills, { recursive: true });
      await symlink(
        join(elsewhere, "agents-local"),
        join(agentsSkills, "agents-local"),
        "dir",
      );
      await symlink(
        join(elsewhere, "home-local"),
        join(homeSkills, "home-local"),
        "dir",
      );
      vi.stubEnv("HOME", join(folder, "home"));
      vi.stubEnv("USERPROFILE", join(folder, "home"));
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      await run?.close();
      run = undefined;
      await removeCodexFolder(folder);
    });

    it.each([
      { setting: "off", allowsLocalSkills: false, shown: ["own"] },
      {
        setting: "on",
        allowsLocalSkills: true,
        shown: ["own", ...AGENTS_FOLDER_SKILLS, "home-local"],
      },
    ])(
      "with Machine-local skills $setting, are $shown: a package's own, even one pnpm links, and never one its folder links to (fails a check of the listed path against the root as given, or one that takes every skill outside the roots for the user's)",
      async ({ allowsLocalSkills, shown }) => {
        run = await openRealCodexRun(
          () => ({ kind: "say", text: "done" }),
          () => null,
          {
            directory: project,
            allowsLocalSkills,
            skillDirs: [
              {
                module: "shop",
                dir: join(project, "node_modules", "shop", "skills"),
              },
            ],
          },
        );
        await run.runTurn("normal", SKILLS.map((name) => `$${name}`).join(" "));
        const requests = JSON.stringify(run.modelRequests());
        expect(
          SKILLS.filter((name) => requests.includes(`about ${name}`)),
        ).toEqual(shown);
        expect(
          SKILLS.filter((name) => requests.includes(`body of ${name}`)),
        ).toEqual(shown);
      },
      TEST_TIMEOUT_MS,
    );
  },
);
