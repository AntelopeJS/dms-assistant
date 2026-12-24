import type { ChangeSetRecord } from "../state/types.js";
import type { ShadowGit, TreeFile } from "./shadow-git.js";

export function pathsOf(record: ChangeSetRecord): string[] {
  return record.files.map((file) => file.path);
}

interface Step {
  paths: string[];
  from: string;
  to: string;
}

export function undoStep(record: ChangeSetRecord): Step {
  return {
    paths: pathsOf(record),
    from: record.afterTree,
    to: record.beforeTree,
  };
}

export function redoStep(record: ChangeSetRecord): Step {
  return {
    paths: pathsOf(record),
    from: record.beforeTree,
    to: record.afterTree,
  };
}

type Files = Map<string, TreeFile | undefined>;

/** What steps leave in the project, worked out before anything is written. */
export interface Plan {
  changed: Files;
  overlaps: string[];
}

function isSame(a: TreeFile | undefined, b: TreeFile | undefined): boolean {
  return a?.blob === b?.blob && a?.mode === b?.mode;
}

async function stepFile(
  git: ShadowGit,
  ours: TreeFile | undefined,
  base: TreeFile | undefined,
  theirs: TreeFile | undefined,
): Promise<{ file: TreeFile | undefined; overlaps: boolean }> {
  if (isSame(ours, base)) return { file: theirs, overlaps: false };
  if (isSame(ours, theirs) || isSame(base, theirs)) {
    return { file: ours, overlaps: false };
  }
  if (ours === undefined || base === undefined || theirs === undefined) {
    return { file: theirs, overlaps: true };
  }
  return git.merge({ ours, base, theirs });
}

async function renamesToFreePaths(
  git: ShadowGit,
  step: Step,
  files: Files,
): Promise<Array<[string, string]>> {
  const renames = await git.renames(step.from, step.to);
  return [...renames].filter(([, target]) => files.get(target) === undefined);
}

async function takeStep(
  git: ShadowGit,
  step: Step,
  files: Files,
): Promise<string[]> {
  const from = await git.filesIn(step.from, step.paths);
  const to = await git.filesIn(step.to, step.paths);
  const overlaps: string[] = [];
  const pending = new Set(step.paths);
  const settle = async (source: string, target: string) => {
    const { file, overlaps: isOverlapped } = await stepFile(
      git,
      files.get(source),
      from.get(source),
      to.get(target),
    );
    if (isOverlapped) overlaps.push(source);
    files.set(source, undefined).set(target, file);
    pending.delete(source);
    pending.delete(target);
  };
  for (const [source, target] of await renamesToFreePaths(git, step, files)) {
    await settle(source, target);
  }
  for (const file of pending) await settle(file, file);
  return overlaps;
}

export async function planSteps(git: ShadowGit, steps: Step[]): Promise<Plan> {
  const paths = [...new Set(steps.flatMap((step) => step.paths))];
  const now = await git.filesIn(await git.snapshot(), paths);
  const files: Files = new Map(now);
  const overlaps = new Set<string>();
  for (const step of steps) {
    for (const file of await takeStep(git, step, files)) overlaps.add(file);
  }
  const changed = [...files].filter(
    ([file, after]) => !isSame(now.get(file), after),
  );
  return { changed: new Map(changed), overlaps: [...overlaps].sort() };
}
