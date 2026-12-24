/** The marker lines `git merge-file --diff3` writes around each conflict. */
export interface ConflictMarkers {
  ours: string;
  base: string;
  separator: string;
  theirs: string;
}

export interface SettledMerge {
  text: string;
  /** Whether lines of `ours` were dropped because they overlap those of `theirs`. */
  overlaps: boolean;
}

interface Conflict {
  ours: string[];
  base: string[];
  theirs: string[];
}

/** Where `base` is in `lines`, or undefined when it is empty, absent or there twice. */
function onlyPlaceOf(base: string[], lines: string[]): number | undefined {
  if (base.length === 0) return undefined;
  const places = lines
    .map((_, start) => start)
    .filter((start) =>
      base.every((line, offset) => lines[start + offset] === line),
    );
  return places.length === 1 ? places[0] : undefined;
}

/**
 * Both sides of a conflict where `side` only added lines before or after the
 * base's: git calls neighbours a conflict, but `other` takes the place of the
 * base's lines and the added ones stay around it.
 */
function keptAround(
  side: string[],
  base: string[],
  other: string[],
): string[] | undefined {
  const start = onlyPlaceOf(base, side);
  if (start === undefined) return undefined;
  return [
    ...side.slice(0, start),
    ...other,
    ...side.slice(start + base.length),
  ];
}

function bothSides({ ours, base, theirs }: Conflict): string[] | undefined {
  return keptAround(ours, base, theirs) ?? keptAround(theirs, base, ours);
}

/**
 * Settles the conflicts of a `git merge-file --diff3` output: both sides where
 * their lines are only neighbours, and `theirs` where they overlap.
 */
export function settleConflicts(
  merged: string,
  markers: ConflictMarkers,
): SettledMerge {
  const settled: string[] = [];
  let overlaps = false;
  let conflict: Conflict | undefined;
  let side: string[] = settled;
  for (const line of merged.split(/(?<=\n)/)) {
    const marker = line.trimEnd();
    if (marker === markers.ours) {
      conflict = { ours: [], base: [], theirs: [] };
      side = conflict.ours;
    } else if (conflict !== undefined && marker === markers.base) {
      side = conflict.base;
    } else if (conflict !== undefined && marker === markers.separator) {
      side = conflict.theirs;
    } else if (conflict !== undefined && marker === markers.theirs) {
      const both = bothSides(conflict);
      overlaps ||= both === undefined;
      settled.push(...(both ?? conflict.theirs));
      conflict = undefined;
      side = settled;
    } else {
      side.push(line);
    }
  }
  return { text: settled.join(""), overlaps };
}
