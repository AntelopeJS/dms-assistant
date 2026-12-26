---
name: formal-change-sets
description: TLA+ model of the sidecar's change sets (the before and after snapshots a turn takes, the owner's Undo, Undo with the later sets, and Redo, all through the one checkpoint lock), checked with TLC. Use when a change touches a file in its coverage record, or when a change to checkpoints, Undo, Redo or how turns record their files needs proof that it breaks no rule of the owner's lines.
---

# Formal check: change sets, Undo and Redo

Undo and Redo are the only part of the assistant that rewrites the owner's project files on request, and a wrong order of steps loses lines the owner kept or brings back lines the owner removed. Tests check the orders someone wrote down. This check lets TLC try every order of turns, edits, Undo and Redo within the bounds below.

`ChangeSets.tla` models a file as the set of change sets whose lines it holds. An agent's edit adds its turn's lines. An Undo or a Redo merges the change between the set's two snapshots into the file as it is, line by line. Each step the model takes in one go is one step in the code: the lock (`serialize`) runs one task at a time, in order. Undo and Redo check the set's state and choose their targets on the lock, so a request that waits behind another sees what that one changed.

## Run it

```sh
node .agents/skills/formal-change-sets/check.mjs
```

It needs Node 24 and Java 11 or later from `$JAVA`, else `java` on PATH, else the `eclipse-temurin:21-jre` Docker image (set `TLC_DOCKER_PREFIX` to name the containers). The first run downloads TLC 1.7.4 into `~/.cache/antelopejs-formal` (or `$XDG_CACHE_HOME/antelopejs-formal`) and checks its SHA-256. A run takes about 30 s and explores about 92,000 states for `Sequential.cfg` and 119,000 for `ChangeSets.cfg`.

- Exit 0 means every rule that held still holds, and each finding still breaks with its recorded counterexample length.
- Exit 1 means a rule changed. `BROKEN` names a rule that held and now breaks. `CHANGED` names a finding whose shortest counterexample changed length. `HOLDS` names a finding that no longer breaks. The script keeps TLC's output in a temporary folder and prints its path.
- Exit 2 means TLC or Java could not run.

`check.mjs` follows the output contract of the shared runner in `@antelopejs/tooling-configs/formal`. The repository pins a pack release without it; when the pack moves to 0.2.18 or later, `check.mjs` can call `checkSpec` twice instead.

## When to run it

Run it when a change touches any file in the coverage record below. A changed rule (exit 1) fails the change, and the recorded findings fail it only when the diff changes what the covered code does.

## The configs

| Config | Bounds | What it allows |
| --- | --- | --- |
| `Sequential.cfg` | 3 turns, 2 files, 2 tasks queued | One turn at a time, and the owner clicks only when nothing waits on the lock. Only the logic of Undo and Redo is left. |
| `ChangeSets.cfg` | 2 turns, 2 files, 2 tasks queued | What the code allows: two chats run turns at once, and Undo or Redo may land while a turn runs or while other tasks wait. |

A pass covers these bounds, not every project. Edits only add lines, and lines of two sets never overlap: the model has no edit that removes another set's line, no Undo that drops overlapping lines, no rename, no failed snapshot, no retention prune, no Builder operation, and no link: `write` deletes no file through a folder that became a link. The model has one person, who may use every conversation, as on the Changes page (`POST /ai/changes/:id/undo`). An undo over the chat socket takes only the later sets of conversations its sender may use; `formal-chat-ownership` checks that.

## The rules

| Rule | Plain sentence | Sequential | ChangeSets |
| --- | --- | --- | --- |
| `TypeOK` | Every variable keeps its type. | holds | holds |
| `ConcurrentTurnsAreFlagged` | Two turns that ran at once are both flagged overlapped. | not checked | holds |
| `SetHoldsOnlyItsTurnsLines` | A change set not flagged overlapped lists only files its own turn edited. | holds | finding F4 |
| `UndoReachesLaterSets` | An Undo with the later sets leaves no later Applied set on its files. | holds | holds (F5 fixed) |
| `UndoAloneKeepsLaterLines` | Undoing a set alone keeps the later sets' lines, as the Changes docs say. | holds (F1 fixed) | not checked |
| `RedoKeepsAppliedLines` | A Redo never removes lines of a set that is Applied. | holds (F2 fixed) | not checked |
| `RedoLeavesUndoneLinesOut` | A Redo never puts back lines of another set that is Undone. | holds (F2 fixed) | not checked |
| `UndoLeavesUndoneLinesOut` | An Undo never puts back lines of a set that is Undone. | holds (F3 fixed) | not checked |
| `UndoKeepsAppliedLines` | An Undo with the later sets never removes lines of a set it leaves Applied. | holds (F3 fixed) | not checked |

`check.mjs` records each finding's counterexample length in `CHECKS`. The harm, for every lines rule: the Changes page says Applied or Undone, and the files say otherwise, so the owner ships lines they undid or loses lines they kept.

## Findings at the sync commit

Each finding was replayed against the real code at the sync commit, with `createCheckpoints`, `createShadowGit` and `createChangeSetStore` from the built sidecar over a scratch project. The replays were scratch scripts and are not committed. In each, set A appends the line `A` to `f.txt` and set B the line `B`.

- **F1 to F3, fixed: Undo and Redo put back whole files.** `restore` checked out each file as a snapshot held it, so an Undo of a set alone dropped the later sets' lines (F1, `UndoAloneKeepsLaterLines`, was 13 states), a Redo dropped lines of an Applied set or brought back those of an Undone one (F2, `RedoKeepsAppliedLines` and `RedoLeavesUndoneLinesOut`, were 15 states each), and an Undo did the same through its before snapshot (F3, `UndoLeavesUndoneLinesOut` and `UndoKeepsAppliedLines`, were 15 and 17 states). Undo and Redo now merge the change between a set's two snapshots into the file as it is. When later lines overlap it, they are refused and change nothing, unless the owner lets the Undo drop those lines. The cases of `sidecar/tests/unit/checkpoints-later-lines.test.ts` replay F1 and the Redo of F2, and failed before the fix.
- **F4, an Undo during a turn is recorded as that turn's change (`SetHoldsOnlyItsTurnsLines`, 12 states).** A is recorded; turn T starts and takes its before snapshot; the owner undoes A; T ends. T's after snapshot differs from its before snapshot on `f.txt`, so T's change set lists `f.txt` although T's agent never wrote it, and `markOverlaps` only flags turns, so T is not flagged. Undoing T then puts `A` back. Replay: T's files `["f.txt"]`, overlapped false; after undoing T, `f.txt` is `base A` with A and T both undone. Neither the HTTP route nor the chat socket refuses an Undo while a turn runs.
- **F5, fixed: an Undo misses a set recorded while it waits (`UndoReachesLaterSets`, was 12 states).** `undo()` and `redo()` ran `requireState` and `laterConflicts` when asked, before the lock. A turn that finished just before, whose after snapshot still waited on the lock, was recorded after the targets were chosen, so the Undo restored the shared file and left that set Applied without its lines. The same early check let "undo A with the later sets" followed at once by "undo B" restore B twice, which left `f.txt` holding A's line with A and B both Undone. Both now run on the lock, and a request for a set no longer in the state it expects is refused with `Change set #<n> is already <state>.`. The case `answers that a later set is already undone when its undo arrives right after an undo that took it along` in `sidecar/tests/unit/checkpoints.test.ts` replays the second order and failed before the fix.

F4 needs a turn running while the owner clicks.

## Read every result with /statechart

Read each TLC result with the pstack `/statechart` skill. Work on a copy of `ChangeSets.tla` and the two configs in a scratch folder outside the repo, since it writes its output next to its input. The spec is `ChangeSets.tla`. Chart `Sequential.cfg` for Undo and Redo alone, and `ChangeSets.cfg` for turns that overlap. Pass today's findings as the rules expected to break. A new bug shows as a new numbered path, and a fix shows which bug paths it removes.

## Real bug or modeling error

Replay the counterexample against the code, one action per step, with the coverage record below. `RequestUndo` and `RequestRedo` are a click on Undo or Redo (`POST /ai/changes/:id/undo` and `/redo`); `BeginTurn` and `Finish` are a chat turn's start and end; `RunLock` is the next task on the lock. A step order is a modeling error when the code cannot produce it, most likely because two model steps are one synchronous run in the code. Then fix the model, keep the rule, and say why. Otherwise reproduce it with `createCheckpoints` over a scratch project, or through the Changes page with a journey of `e2e/journeys/changes.mjs`, and assert only what the owner sees: the file's text and the set's state.

## Changing the model

- For an intended code change, edit the action that maps to that code, keep its comment naming the code, then rerun.
- Never weaken or drop a rule to make the check pass. A fixed finding moves out of `CHECKS` once a replay confirms the fix. A new finding goes into `CHECKS` with its counterexample length, and into this file with its replay.
- After you confirm that the model describes the code at a newer commit, move the sync commit forward. Do it only then.

## Coverage record

Sync commit: `b122d6a2`. The model also describes the merge of W727f4e01-103, which replaced `restore`: move the sync commit to the commit that merged it. To see whether the model needs another look:

```sh
git diff --stat b122d6a2 -- sidecar/src/checkpoints sidecar/src/server/change-set-actions.ts sidecar/src/server/turns.ts
```

| Model action | Code |
| --- | --- |
| `BeginTurn` | `beginTurn`, `markOverlaps` (sidecar/src/checkpoints/checkpoints.ts:225-257), called from `beginTurn` in sidecar/src/server/turns.ts:287 |
| `Edit` | a mutating tool after `TurnCheckpoint.ready()` |
| `Finish`, `TakeAfter` | `finish`, `recordTurn`, `buildRecord` (checkpoints.ts:179-223, 244), `changedFiles` (sidecar/src/checkpoints/shadow-git.ts:221) |
| `TakeBefore` | the `before` snapshot in `beginTurn`, `snapshot` (shadow-git.ts:187) |
| `RunLock`, `queue` | `serialize` (checkpoints.ts:153) |
| `RequestUndo` | `undo` up to `serialize` (checkpoints.ts:371-379), `handleChangeSetAction` (sidecar/src/server/change-set-actions.ts) |
| `RunUndo`, `Refuse`, `Later`, `Desc`, `Merge`, `UndoAll` | `undo`'s serialized task: `requireRecord`, `requireState`, `laterConflicts`, `requireNoOverlap` (checkpoints.ts:379-391), `planSteps` and `takeStep` (sidecar/src/checkpoints/steps.ts), `merge` and `write` (shadow-git.ts:372-422), `markState` (checkpoints.ts:344) |
| `RequestRedo`, `RunRedo`, `Refuse` | `redo` (checkpoints.ts:393-407) |
