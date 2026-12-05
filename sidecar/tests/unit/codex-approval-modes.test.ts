import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import {
  CHAT_MODES,
  type ChatMode,
  type TurnSettings,
} from "../../src/state/settings-types.js";
import {
  APPROVED,
  buildHandler,
  changesOf,
  COMMAND_REQUEST,
  FILE_CHANGE_REQUEST,
  ITEM_ID,
  PATCH_DIFF,
  PROJECT_ROOT,
  settings,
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

function editOf(changed: string) {
  return [{ path: changed, kind: "update", diff: PATCH_DIFF }];
}

/** Runs one request and reports what the handler did with it, and in what order. */
async function observe(
  mode: ChatMode,
  request: typeof FILE_CHANGE_REQUEST | typeof COMMAND_REQUEST,
  options: {
    changes?: ReturnType<typeof changesOf>;
    settings?: Partial<TurnSettings>;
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
    "declines every escalation in safe %s without asking (fails a handler whose mode table outranks safe mode)",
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
