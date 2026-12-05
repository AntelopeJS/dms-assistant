import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { isWithinDirectory } from "../../agent/edit-targets.js";
import {
  isSecretFile,
  reachesSecretFile,
} from "../../agent/project-secrets.js";
import {
  INLINE_SHELL_LINE,
  LOAD_SKILL_FILE_NOT_A_FILE,
  LOAD_SKILL_FILE_NOT_FOUND,
  LOAD_SKILL_FILE_REFUSED_OUTSIDE,
  LOAD_SKILL_FILE_REFUSED_SECRET,
  LOAD_SKILL_FILES_HEADING,
  LOAD_SKILL_MAX_LISTED_FILES,
  LOAD_SKILL_TOOL_DESCRIPTION,
  LOAD_SKILL_TOOL_NAME,
  LOAD_SKILL_UNKNOWN_PREFIX,
  SHELL_LINE_PLACEHOLDER,
  SKILL_FILE_NAME,
} from "../../constants/skills.js";
import type { SkillCatalogItem } from "../../skills/build-catalog.js";
import { defineTool, type McpToolResult } from "../define-tool.js";

const INPUT_SCHEMA = {
  name: z.string(),
  file: z.string().optional(),
} as const;

type FileVerdict = { path: string } | { refusal: string };

function answer(text: string): McpToolResult {
  return { content: [{ type: "text", text }] };
}

function refusal(text: string): McpToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

/**
 * The file of a skill's folder the agent may read: inside the folder both as
 * written and once every link is followed, and no secret file, whatever link
 * leads to it.
 */
async function readableFile(
  skill: SkillCatalogItem,
  file: string,
): Promise<FileVerdict> {
  const target = path.resolve(skill.dir, file);
  if (!isWithinDirectory(path.resolve(skill.dir), target)) {
    return { refusal: LOAD_SKILL_FILE_REFUSED_OUTSIDE };
  }
  if (await reachesSecretFile(target, skill.dir)) {
    return { refusal: LOAD_SKILL_FILE_REFUSED_SECRET };
  }
  let real: string;
  let root: string;
  try {
    [real, root] = await Promise.all([realpath(target), realpath(skill.dir)]);
  } catch {
    return { refusal: LOAD_SKILL_FILE_NOT_FOUND };
  }
  if (!isWithinDirectory(root, real)) {
    return { refusal: LOAD_SKILL_FILE_REFUSED_OUTSIDE };
  }
  if (isSecretFile(real)) return { refusal: LOAD_SKILL_FILE_REFUSED_SECRET };
  const isFile = await stat(real).then(
    (info) => info.isFile(),
    () => false,
  );
  return isFile ? { path: real } : { refusal: LOAD_SKILL_FILE_NOT_A_FILE };
}

function withoutShellLines(text: string): string {
  return text.replace(INLINE_SHELL_LINE, SHELL_LINE_PLACEHOLDER);
}

/** The files `file` may name, relative to the skill's folder, sorted; SKILL.md is the body, not a file. */
async function listedFiles(skill: SkillCatalogItem): Promise<string[]> {
  const entries = await readdir(skill.dir, {
    recursive: true,
    withFileTypes: true,
  }).catch(() => []);
  const relatives = entries
    .filter((entry) => entry.isFile() || entry.isSymbolicLink())
    .map((entry) =>
      path.relative(skill.dir, path.join(entry.parentPath, entry.name)),
    )
    .filter((relative) => relative !== SKILL_FILE_NAME)
    .sort();
  const checked = await Promise.all(
    relatives.map(async (relative) => ({
      relative,
      verdict: await readableFile(skill, relative),
    })),
  );
  return checked
    .filter(({ verdict }) => "path" in verdict)
    .map(({ relative }) => relative);
}

function filesSection(files: readonly string[]): string {
  if (files.length === 0) return "";
  const shown = files
    .slice(0, LOAD_SKILL_MAX_LISTED_FILES)
    .map((file) => `- ${file}`);
  const hidden = files.length - shown.length;
  const more = hidden > 0 ? [`- … and ${hidden} more`] : [];
  return `\n\n${LOAD_SKILL_FILES_HEADING}\n${[...shown, ...more].join("\n")}`;
}

async function skillBody(skill: SkillCatalogItem): Promise<McpToolResult> {
  const files = await listedFiles(skill);
  return answer(`${withoutShellLines(skill.body)}${filesSection(files)}`);
}

async function skillFile(
  skill: SkillCatalogItem,
  file: string,
): Promise<McpToolResult> {
  const verdict = await readableFile(skill, file);
  if ("refusal" in verdict) return refusal(verdict.refusal);
  const skillFilePath = path.join(skill.dir, SKILL_FILE_NAME);
  const [real, own] = await Promise.all([
    realpath(verdict.path),
    realpath(skillFilePath).catch(() => skillFilePath),
  ]);
  if (real === own) return skillBody(skill);
  return answer(await readFile(real, "utf8"));
}

/**
 * The `load_skill` tool: serves the SKILL.md body and the files of the skills
 * the session loaded, to an agent that has no skills mechanism of its own the
 * sidecar trusts. The names it serves are those of the index the agent reads.
 */
export function buildLoadSkillTool(skills: readonly SkillCatalogItem[]) {
  return defineTool(
    LOAD_SKILL_TOOL_NAME,
    LOAD_SKILL_TOOL_DESCRIPTION,
    INPUT_SCHEMA,
    async ({ name, file }: { name: string; file?: string | undefined }) => {
      const skill = skills.find(
        (candidate) => candidate.name === name || candidate.id === name,
      );
      if (skill === undefined) {
        return refusal(
          `${LOAD_SKILL_UNKNOWN_PREFIX}${skills.map((s) => s.name).join(", ")}`,
        );
      }
      if (file === undefined || file === "") return skillBody(skill);
      return skillFile(skill, file);
    },
  );
}
