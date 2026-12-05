import { vi } from "vitest";
import type { PermissionOutcome } from "../../src/agent/permission-bus.js";
import type { ToolDecision } from "../../src/agent/provider.js";
import type { CodexFileChange } from "../../src/providers/codex/adapter.js";
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_FILE_CHANGE_APPROVAL_METHOD,
} from "../../src/constants/codex.js";
import {
  type CodexPermissionDeps,
  createCodexPermissionHandler,
} from "../../src/providers/codex/permissions.js";
import type { TurnSettings } from "../../src/state/settings-types.js";
import { createTestBus } from "./permission-bus.js";
import { TURN_SETTINGS } from "./turn-settings.js";

export const CONVERSATION = "conv-perm";
export const ITEM_ID = "call_1";
export const PROJECT_ROOT = "/srv/app";
export const CHANGED_PATH = "/srv/app/src/page.ts";
export const COMMAND = "rm -rf build";

export function settings(overrides: Partial<TurnSettings>): TurnSettings {
  return { ...TURN_SETTINGS, generationMode: "vibe", ...overrides };
}

export const APPROVED: PermissionOutcome = {
  isAllowed: true,
  allowedBy: "approved",
};
export const DENIED: PermissionOutcome = {
  isAllowed: false,
  allowedBy: "denied",
};
export const PATCH_DIFF = "@@ -1 +1 @@\n-a\n+b\n";

export function buildBus(outcome: PermissionOutcome) {
  const { bus } = createTestBus();
  const requestPermission = vi
    .spyOn(bus, "requestPermission")
    .mockImplementation(async () => outcome);
  return { bus, requestPermission };
}

export function changesOf(itemId: string): CodexFileChange[] {
  if (itemId !== ITEM_ID) return [];
  return [{ path: CHANGED_PATH, kind: "update", diff: PATCH_DIFF }];
}

export function buildHandler(
  current: TurnSettings,
  outcome = APPROVED,
  getChanges = changesOf,
  extra: Partial<CodexPermissionDeps> = {},
) {
  const { bus, requestPermission } = buildBus(outcome);
  const decisions: ToolDecision[] = [];
  const handler = createCodexPermissionHandler({
    conversationId: CONVERSATION,
    permissionBus: bus,
    getSettings: () => current,
    getChanges,
    hostProjectRoot: PROJECT_ROOT,
    moduleRoots: [],
    getPendingMcpCalls: () => [],
    onToolDecision: (decision) => decisions.push(decision),
    ...extra,
  });
  return { handler, requestPermission, decisions };
}

export const COMMAND_REQUEST = {
  id: 0,
  method: CODEX_COMMAND_APPROVAL_METHOD,
  params: { itemId: ITEM_ID, command: COMMAND },
};

export const FILE_CHANGE_REQUEST = {
  id: 1,
  method: CODEX_FILE_CHANGE_APPROVAL_METHOD,
  params: { itemId: ITEM_ID },
};

/** A file-change approval that names no item, so no change is known for it. */
export const UNNAMED_FILE_CHANGE_REQUEST = {
  id: 2,
  method: CODEX_FILE_CHANGE_APPROVAL_METHOD,
  params: {},
};
