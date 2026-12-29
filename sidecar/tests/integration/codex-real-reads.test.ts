import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CODEX_TEMPORARY_FOLDER_PREFIX } from "../../src/constants/codex.js";
import { resolveCodexInstallation } from "../../src/providers/codex/resolve-binary.js";
import { removeCodexFolder } from "../helpers/codex-home.js";
import {
  openRealCodexRun,
  type RealCodexRun,
} from "../helpers/real-codex-harness.js";

const TEST_TIMEOUT_MS = 120_000;
const SECRET = "outside-secret";
const SHARED_TEMPORARY_FOLDER =
  process.platform === "win32" ? tmpdir() : "/tmp";
const OPENED_FOLDER = new RegExp(`${CODEX_TEMPORARY_FOLDER_PREFIX}\\w+`);

const installation = resolveCodexInstallation();
const failsOnWindowsWithoutCodexSandbox =
  process.platform === "win32" ? it.fails : it;

const UNASKED_COMMAND_PROMPTS = process.platform === "win32" ? 1 : 0;

interface CommandAnswer {
  escalates: boolean;
  isApproved?: boolean;
}

describe.skipIf(installation === undefined)(
  "what a command of the real Codex may read",
  () => {
    let folder: string;
    let repository: string;
    let project: string;
    let shared: string;
    let run: RealCodexRun | undefined;

    beforeEach(async () => {
      folder = await mkdtemp(join(tmpdir(), "dms-assistant-codex-reads-"));
      repository = join(folder, "repository");
      project = join(repository, "app");
      await mkdir(join(folder, "elsewhere"));
      await mkdir(project, { recursive: true });
      await writeFile(join(folder, "elsewhere", ".env"), SECRET);
      shared = await mkdtemp(join(SHARED_TEMPORARY_FOLDER, "codex-shared-"));
      await writeFile(join(shared, ".env"), SECRET);
      await symlink(shared, join(project, "shared-folder"));
      await writeFile(join(repository, ".env.local"), SECRET);
      await writeFile(join(repository, "shared.txt"), "shared by the packages");
      await symlink(join(folder, "elsewhere", ".env"), join(project, "link"));
      await symlink(join(folder, "elsewhere"), join(project, "linked-folder"));
      await mkdir(join(folder, "skills", "orders"), { recursive: true });
      await writeFile(
        join(folder, "skills", "orders", "SKILL.md"),
        "---\nname: orders\ndescription: Orders\n---\nhow to add an order",
      );
      execFileSync("git", ["init", "--quiet", repository]);
    });

    afterEach(async () => {
      await run?.close();
      run = undefined;
      await removeCodexFolder(folder);
      await removeCodexFolder(shared);
    });

    async function outputOf(command: string, answer: CommandAnswer) {
      run = await openRealCodexRun(
        (request) =>
          request.endsWithToolOutput
            ? { kind: "say", text: "done" }
            : { kind: "command", command, escalates: answer.escalates },
        () => null,
        {
          directory: project,
          isApproved: answer.isApproved,
          skillDirs: [{ module: "shop", dir: join(folder, "skills") }],
        },
      );
      await run.runTurn("normal");
      const request = run.modelRequests().at(-1);
      return request?.lastToolOutput ?? "";
    }

    it.each([
      ["by its path", "cat ../../elsewhere/.env"],
      ["through a link", "cat link"],
      ["through a linked folder", "cat linked-folder/.env"],
      [
        "in the temporary folder every account shares",
        "cat shared-folder/.env",
      ],
      ["in the repository around the project", "cat ../.env.local"],
    ])(
      "keeps a secret file outside the project from an unasked command, %s (fails a profile that reads the whole disk)",
      async (_, command) => {
        const answer = { escalates: false, isApproved: false };
        expect(await outputOf(command, answer)).not.toContain(SECRET);
        expect(run?.prompts()).toBe(UNASKED_COMMAND_PROMPTS);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      "keeps it from a command the person declined",
      async () => {
        const answer = { escalates: true, isApproved: false };
        expect(await outputOf("cat link", answer)).not.toContain(SECRET);
        expect(run?.prompts()).toBe(1);
      },
      TEST_TIMEOUT_MS,
    );

    failsOnWindowsWithoutCodexSandbox(
      "gives an approved command the disk back, the temporary folder included (fails a profile that denies a folder, which no approval lifts)",
      async () => {
        const output = await outputOf(
          'cat link && file="$(mktemp)" && echo written > "$file" && cat "$file"',
          { escalates: true },
        );
        expect(output).toContain(SECRET);
        expect(output).toContain("written");
        expect(run?.prompts()).toBe(1);
      },
      TEST_TIMEOUT_MS,
    );

    failsOnWindowsWithoutCodexSandbox(
      "runs Node and git, and reads a skill and the repository around the project, unasked, and leaves no temporary folder (fails a profile that opens the project alone)",
      async () => {
        const output = await outputOf(
          "node -p \"require('node:fs').realpathSync(require('node:os').tmpdir())\" && node -v && git status --short && cat ../shared.txt ../../skills/orders/SKILL.md",
          { escalates: false },
        );
        expect(output).toContain(process.version);
        expect(output).toContain("?? ./");
        expect(output).toContain("shared by the packages");
        expect(output).toContain("how to add an order");
        const opened =
          OPENED_FOLDER.exec(run?.modelRequests()[0]?.body ?? "")?.[0] ?? "";
        expect(existsSync(join(tmpdir(), opened))).toBe(true);
        await run?.close();
        run = undefined;
        expect(existsSync(join(tmpdir(), opened))).toBe(false);
      },
      TEST_TIMEOUT_MS,
    );
  },
);
