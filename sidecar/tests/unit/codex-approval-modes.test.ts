import { mkdir, mkdtemp, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import type { CodexFileChange } from "../../src/providers/codex/adapter.js";
import type { JsonRpcServerRequest } from "../../src/providers/json-rpc.js";
import {
  CHAT_MODES,
  type ChatMode,
  type TurnSettings,
} from "../../src/state/settings-types.js";
import {
  APPROVED,
  buildHandler,
  CHANGED_PATH,
  changesOf,
  COMMAND_REQUEST,
  FILE_CHANGE_REQUEST,
  ITEM_ID,
  PATCH_DIFF,
  PROJECT_ROOT,
  settings,
  UNNAMED_FILE_CHANGE_REQUEST,
} from "../helpers/codex-permission-harness.js";

beforeAll(() => setBuilderAvailable(true));
afterAll(() => setBuilderAvailable(false));

type Approval = "prompts" | "approves" | "declines";

const FILE_CHANGE_APPROVAL: Record<ChatMode, Approval> = {
  normal: "prompts",
  acceptEdits: "approves",
  auto: "approves",
  plan: "declines",
};

const COMMAND_APPROVAL: Record<ChatMode, Approval> = {
  normal: "prompts",
  acceptEdits: "prompts",
  auto: "prompts",
  plan: "declines",
};

const BEHAVIOUR: Record<
  Approval,
  { answer: string; prompts: number; order: string[] }
> = {
  prompts: {
    answer: "accept",
    prompts: 1,
    order: ["prompt", "checkpoint", "answered"],
  },
  approves: {
    answer: "accept",
    prompts: 0,
    order: ["checkpoint", "answered"],
  },
  declines: { answer: "decline", prompts: 0, order: ["answered"] },
};

const EDIT_APPROVING_MODES = CHAT_MODES.filter(
  (mode) => FILE_CHANGE_APPROVAL[mode] === "approves",
);

type Observed = Awaited<ReturnType<typeof observe>>;

function behaviourOf(seen: Observed) {
  return {
    answer: "decision" in seen.answer ? seen.answer.decision : undefined,
    prompts: seen.prompts,
    order: seen.order,
  };
}

function editOf(changed: string, movePath?: string): CodexFileChange[] {
  const change: CodexFileChange = {
    path: changed,
    kind: "update",
    diff: PATCH_DIFF,
  };
  if (movePath !== undefined) change.movePath = movePath;
  return [change];
}

/** Runs one request and reports what the handler did with it, and in what order. */
async function observe(
  mode: ChatMode,
  request: JsonRpcServerRequest,
  options: {
    changes?: CodexFileChange[];
    settings?: Partial<TurnSettings>;
    deps?: Parameters<typeof buildHandler>[3];
  } = {},
) {
  const order: string[] = [];
  const { handler, requestPermission, decisions } = buildHandler(
    settings({ mode, ...options.settings }),
    APPROVED,
    () => options.changes ?? changesOf(ITEM_ID),
    {
      beforeMutation: async () => {
        await Promise.resolve();
        order.push("checkpoint");
      },
      ...options.deps,
    },
  );
  requestPermission.mockImplementation(async () => {
    order.push("prompt");
    return APPROVED;
  });
  const answer = await handler.handle(request);
  order.push("answered");
  return {
    answer,
    order,
    decisions,
    prompts: requestPermission.mock.calls.length,
    denials: handler.consecutiveDenials(),
  };
}

describe("approval by mode", () => {
  it.each(CHAT_MODES)(
    "answers a file change as the table says in %s (fails a handler that prompts for every edit, or one that approves in every mode)",
    async (mode) => {
      const seen = await observe(mode, FILE_CHANGE_REQUEST);
      expect(behaviourOf(seen)).toEqual(BEHAVIOUR[FILE_CHANGE_APPROVAL[mode]]);
    },
  );

  it.each(CHAT_MODES)(
    "answers a command as the table says in %s (fails a handler that approves commands in Accept edits or Auto)",
    async (mode) => {
      const seen = await observe(mode, COMMAND_REQUEST);
      expect(behaviourOf(seen)).toEqual(BEHAVIOUR[COMMAND_APPROVAL[mode]]);
    },
  );

  it.each(EDIT_APPROVING_MODES)(
    "records no decision for a file change %s approves, so the audit reads an edit run without one as a rule (fails a handler that reports it as approved by the person)",
    async (mode) => {
      const seen = await observe(mode, FILE_CHANGE_REQUEST);
      expect(seen.decisions).toEqual([]);
      expect(seen.denials).toBe(0);
    },
  );

  it.each(CHAT_MODES)(
    "declines every escalation in safe %s without asking (fails a handler whose mode table outranks MCP mode)",
    async (mode) => {
      const seen = await observe(mode, FILE_CHANGE_REQUEST, {
        settings: { generationMode: "safe" },
      });
      expect(behaviourOf(seen)).toEqual(BEHAVIOUR.declines);
    },
  );

  it.each(EDIT_APPROVING_MODES)(
    "declines a patch onto a secret file in %s without asking (fails a handler that approves before it checks the secret files)",
    async (mode) => {
      const seen = await observe(mode, FILE_CHANGE_REQUEST, {
        changes: editOf(`${PROJECT_ROOT}/.env`),
      });
      expect(behaviourOf(seen)).toEqual(BEHAVIOUR.declines);
      expect(seen.decisions.map((decision) => decision.allowedBy)).toEqual([
        "blocked",
      ]);
    },
  );
});

describe("approval by mode: what still asks", () => {
  const ALWAYS_ASK_PATHS = [
    `${PROJECT_ROOT}/.git/hooks/pre-commit`,
    `${PROJECT_ROOT}/antelope.config.ts`,
    `${PROJECT_ROOT}/package.json`,
    `${PROJECT_ROOT}/.yarn/releases/yarn-4.9.1.cjs`,
    `${PROJECT_ROOT}/node_modules/.cache/dms-assistant/settings.json`,
  ];

  it.each(
    EDIT_APPROVING_MODES.flatMap((mode) =>
      ALWAYS_ASK_PATHS.map((changed) => [mode, changed] as const),
    ),
  )(
    "still asks in %s before a patch to %s (fails a handler that approves every file change, git hooks, project config and dependency files included)",
    async (mode, changed) => {
      const seen = await observe(mode, FILE_CHANGE_REQUEST, {
        changes: editOf(changed),
      });
      expect(behaviourOf(seen)).toEqual(BEHAVIOUR.prompts);
    },
  );

  it.each(EDIT_APPROVING_MODES)(
    "approves a dependency file in %s once the dependency ask is off (fails a handler that asks for dependency files whatever the setting says)",
    async (mode) => {
      const seen = await observe(mode, FILE_CHANGE_REQUEST, {
        changes: editOf(`${PROJECT_ROOT}/package.json`),
        settings: { alwaysAskDependencies: false },
      });
      expect(behaviourOf(seen)).toEqual(BEHAVIOUR.approves);
    },
  );
});

describe("approval by mode: where a file change lands", () => {
  const OUTSIDE_CHANGES = [
    {
      name: "an absolute path outside the project",
      changes: editOf("/srv/other/dotfile-rc"),
    },
    {
      name: "a sibling folder that only shares the project folder's name as a prefix",
      changes: editOf(`${PROJECT_ROOT}-sibling/page.ts`),
    },
    {
      name: "a path that climbs out of the project with ..",
      changes: editOf(`${PROJECT_ROOT}/../other/page.ts`),
    },
    {
      name: "a relative path that climbs out of the project",
      changes: editOf("../other/page.ts"),
    },
    {
      name: "a rename whose destination is outside the project",
      changes: editOf(CHANGED_PATH, "/srv/other/page.ts"),
    },
  ];

  it.each(
    EDIT_APPROVING_MODES.flatMap((mode) =>
      OUTSIDE_CHANGES.map(
        ({ name, changes }) => [mode, name, changes] as const,
      ),
    ),
  )(
    "asks in %s before a patch to %s (fails a handler that approves a file change wherever it lands)",
    async (mode, _name, changes) => {
      const seen = await observe(mode, FILE_CHANGE_REQUEST, { changes });
      expect(behaviourOf(seen)).toEqual(BEHAVIOUR.prompts);
    },
  );

  it.each(EDIT_APPROVING_MODES)(
    "approves in %s a patch to the project, a relative path and a rename inside it included (fails a handler that asks about every path)",
    async (mode) => {
      for (const changes of [
        editOf("src/page.ts"),
        editOf(CHANGED_PATH, `${PROJECT_ROOT}/src/renamed.ts`),
      ]) {
        const seen = await observe(mode, FILE_CHANGE_REQUEST, { changes });
        expect(behaviourOf(seen)).toEqual(BEHAVIOUR.approves);
      }
    },
  );

  it.each(EDIT_APPROVING_MODES)(
    "approves in %s a patch to a module root, and asks when one file of the patch is outside every root (fails a handler that reads the host project alone, or one that checks the first file only)",
    async (mode) => {
      const moduleRoot = "/srv/modules/dms-builder";
      const deps = { moduleRoots: [moduleRoot] };
      const inModule = await observe(mode, FILE_CHANGE_REQUEST, {
        changes: editOf(`${moduleRoot}/src/index.ts`),
        deps,
      });
      expect(behaviourOf(inModule)).toEqual(BEHAVIOUR.approves);
      const mixed = await observe(mode, FILE_CHANGE_REQUEST, {
        changes: [...editOf(CHANGED_PATH), ...editOf("/srv/other/dotfile-rc")],
        deps,
      });
      expect(behaviourOf(mixed)).toEqual(BEHAVIOUR.prompts);
    },
  );

  describe("on disk", () => {
    let root: string;
    let outside: string;

    beforeAll(async () => {
      root = await mkdtemp(path.join(tmpdir(), "codex-lands-"));
      outside = await mkdtemp(path.join(tmpdir(), "codex-outside-"));
      await mkdir(path.join(root, "src"));
      await symlink(outside, path.join(root, "linked"));
      await symlink(root, `${root}-alias`);
    });

    afterAll(async () => {
      await rm(`${root}-alias`, { force: true });
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    });

    it.each(EDIT_APPROVING_MODES)(
      "asks in %s before a patch through a symlink of the project that leads outside it (fails a handler that compares the path as written)",
      async (mode) => {
        const seen = await observe(mode, FILE_CHANGE_REQUEST, {
          changes: editOf(path.join(root, "linked", "dotfile-rc")),
          deps: { hostProjectRoot: root },
        });
        expect(behaviourOf(seen)).toEqual(BEHAVIOUR.prompts);
      },
    );

    it.each(EDIT_APPROVING_MODES)(
      "approves in %s a patch inside a project that is itself reached through a symlink (fails a handler that compares the real path of the file with the unresolved root)",
      async (mode) => {
        const seen = await observe(mode, FILE_CHANGE_REQUEST, {
          changes: editOf(path.join(`${root}-alias`, "src", "page.ts")),
          deps: { hostProjectRoot: root },
        });
        expect(behaviourOf(seen)).toEqual(BEHAVIOUR.approves);
        const viaRoot = await observe(mode, FILE_CHANGE_REQUEST, {
          changes: editOf(path.join(root, "src", "page.ts")),
          deps: { hostProjectRoot: `${root}-alias` },
        });
        expect(behaviourOf(viaRoot)).toEqual(BEHAVIOUR.approves);
      },
    );
  });

  it.each(EDIT_APPROVING_MODES)(
    "asks in %s when the approval names no change, whether it carries no item or the item has no change recorded (fails a handler that approves a patch it cannot see)",
    async (mode) => {
      const unnamed = await observe(mode, UNNAMED_FILE_CHANGE_REQUEST);
      expect(behaviourOf(unnamed)).toEqual(BEHAVIOUR.prompts);
      const empty = await observe(mode, FILE_CHANGE_REQUEST, { changes: [] });
      expect(behaviourOf(empty)).toEqual(BEHAVIOUR.prompts);
    },
  );
});

describe("approval by mode: handler state", () => {
  it("refuses to approve once the turn is cancelled, and approves again after resume (fails a handler that approves a cancelled turn's edit)", async () => {
    const { handler, requestPermission } = buildHandler(
      settings({ mode: "acceptEdits" }),
    );
    handler.cancelPending();
    expect(await handler.handle(FILE_CHANGE_REQUEST)).toEqual({
      decision: "decline",
    });
    handler.resume();
    expect(await handler.handle(FILE_CHANGE_REQUEST)).toEqual({
      decision: "accept",
    });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("reads the mode live, so a switch from Ask first to Accept edits applies to the next edit (fails a handler that bakes the mode into the session)", async () => {
    const current = settings({ mode: "normal" });
    const { handler, requestPermission } = buildHandler(current);
    await handler.handle(FILE_CHANGE_REQUEST);
    expect(requestPermission).toHaveBeenCalledTimes(1);
    current.mode = "acceptEdits";
    await handler.handle(FILE_CHANGE_REQUEST);
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it("clears the denial count when it approves (fails a handler that keeps counting refusals across an approved edit)", async () => {
    const current = settings({ generationMode: "safe", mode: "acceptEdits" });
    const { handler } = buildHandler(current);
    await handler.handle(FILE_CHANGE_REQUEST);
    expect(handler.consecutiveDenials()).toBe(1);
    current.generationMode = "vibe";
    await handler.handle(FILE_CHANGE_REQUEST);
    expect(handler.consecutiveDenials()).toBe(0);
  });

  it("creates the missing directories of an added file when it approves, as it does after a prompt (fails a handler whose approve path skips them, which leaves Codex unable to write the patch under its read-only profile)", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "codex-approve-"));
    try {
      const added = path.join(root, "src", "new", "page.ts");
      const { handler } = buildHandler(
        settings({ mode: "acceptEdits" }),
        APPROVED,
        () => [{ path: added, kind: "add", diff: "+a\n" }],
        { hostProjectRoot: root },
      );
      expect(await handler.handle(FILE_CHANGE_REQUEST)).toEqual({
        decision: "accept",
      });
      expect((await stat(path.dirname(added))).isDirectory()).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
