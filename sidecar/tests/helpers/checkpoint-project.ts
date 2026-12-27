import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type Checkpoints,
  checkpointExcludes,
  createCheckpoints,
  type TurnChangeMeta,
} from "../../src/checkpoints/checkpoints.js";
import { createShadowGit } from "../../src/checkpoints/shadow-git.js";
import { createChangeSetStore } from "../../src/state/change-sets.js";
import type { ChangeSetActor } from "../../src/state/types.js";

const STATE_SEGMENTS = ["node_modules", ".cache", "dms-assistant"];
export const RETENTION_DAYS = 30;

export const CAMILLE = { userId: "u-camille", name: "Camille" };
export const DANA = { userId: "u-dana", name: "Dana" };

export function meta(
  title: string,
  asker: ChangeSetActor = CAMILLE,
): TurnChangeMeta {
  return {
    conversationId: "conv-1",
    title,
    agent: "claude",
    scope: "vibe",
    isAutoFix: false,
    asker,
    approvalsNeeded: 1,
    builderOps: 0,
    typecheck: "skipped",
  };
}

export interface Project {
  root: string;
  stateDir: string;
  checkpoints: Checkpoints;
}

export async function openProject(root: string): Promise<Project> {
  const stateDir = join(root, ...STATE_SEGMENTS);
  const checkpoints = createCheckpoints({
    git: createShadowGit({
      gitDir: join(stateDir, "checkpoints.git"),
      workTree: root,
      extraExcludes: checkpointExcludes(stateDir, root),
    }),
    store: createChangeSetStore(join(stateDir, "change-sets.json")),
  });
  await checkpoints.start(RETENTION_DAYS);
  return { root, stateDir, checkpoints };
}

export async function turn(
  project: Project,
  title: string,
  edit: () => Promise<void>,
  asker?: ChangeSetActor,
) {
  const checkpoint = project.checkpoints.beginTurn("conv-1");
  await checkpoint.ready();
  await edit();
  return checkpoint.finish(meta(title, asker));
}

export const read = (root: string, file: string) =>
  readFile(join(root, file), "utf8");

export function idOf(record: { id: string } | null | undefined): string {
  if (record === null || record === undefined) {
    throw new Error("expected a change set record");
  }
  return record.id;
}
