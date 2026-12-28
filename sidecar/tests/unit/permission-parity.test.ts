import { describe, expect, it } from "vitest";
import { isAcpAgentName } from "../../src/constants/acp-agents.js";
import type { PermissionBus } from "../../src/agent/permission-bus.js";
import {
  CODEX_APPROVAL_DECISIONS,
  CODEX_COMMAND_APPROVAL_METHOD,
} from "../../src/constants/codex.js";
import {
  PERMISSION_DECISIONS,
  SDK_PERMISSION_BEHAVIOR,
} from "../../src/constants/permissions.js";
import type { PermissionDecisionValue } from "../../src/protocol/messages.js";
import { createAcpAdapter } from "../../src/providers/acp/adapter.js";
import { createAcpPermissionHandler } from "../../src/providers/acp/permissions.js";
import { ACP_TOOL_NAMES } from "../../src/providers/acp/tool-items.js";
import { bridgeCanUseTool } from "../../src/providers/claude/provider.js";
import { createCodexPermissionHandler } from "../../src/providers/codex/permissions.js";
import { CODEX_TOOL_NAMES } from "../../src/providers/codex/tool-items.js";
import {
  type NativeProviderName,
  PROVIDER_NAMES,
  type ProviderName,
} from "../../src/state/types.js";
import {
  createTestBus,
  TEST_PROJECT_ROOT,
  type TestBus,
} from "../helpers/permission-bus.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

const CONVERSATION = "conv-parity";
const COMMAND = "rm -rf build";
/** What each provider calls the command, and so what its prompt names. */
const NATIVE_COMMAND_TOOL_NAME: Record<NativeProviderName, string> = {
  claude: "Bash",
  codex: CODEX_TOOL_NAMES.COMMAND,
};

function commandToolNameOf(provider: ProviderName): string {
  return isAcpAgentName(provider)
    ? ACP_TOOL_NAMES.COMMAND
    : NATIVE_COMMAND_TOOL_NAME[provider];
}
const PROMPT_TIMEOUT_MS = 200;

/** Asks the provider's own permission binding, and says whether it allowed. */
type AskThroughBinding = (bus: PermissionBus) => Promise<boolean>;

const ALLOW_OPTION = "allow";

/** Asks through the ACP handler, with the request an agent sends for a command. */
const askThroughAcp: AskThroughBinding = async (bus) => {
  const adapter = createAcpAdapter(true);
  const handler = createAcpPermissionHandler({
    conversationId: CONVERSATION,
    permissionBus: bus,
    getSettings: () => ({ ...TURN_SETTINGS, generationMode: "vibe" }),
    hostProjectRoot: TEST_PROJECT_ROOT,
    moduleRoots: [],
    nameCall: (request) => adapter.nameCall(request.toolCall).call,
  });
  const answer = await handler.handle({
    id: 0,
    method: "session/request_permission",
    params: {
      sessionId: "session-1",
      toolCall: {
        toolCallId: "call-1",
        kind: "execute",
        title: COMMAND,
        rawInput: { command: COMMAND },
      },
      options: [
        { optionId: ALLOW_OPTION, name: "Allow", kind: "allow_once" },
        { optionId: "reject", name: "Reject", kind: "reject_once" },
      ],
    },
  });
  return JSON.stringify(answer).includes(`"optionId":"${ALLOW_OPTION}"`);
};

const NATIVE_BINDINGS: Record<NativeProviderName, AskThroughBinding> = {
  claude: async (bus) => {
    const result = await bridgeCanUseTool(
      bus,
      CONVERSATION,
      NATIVE_COMMAND_TOOL_NAME.claude,
      { command: COMMAND },
    );
    return result.behavior === SDK_PERMISSION_BEHAVIOR.ALLOW;
  },
  codex: async (bus) => {
    const handler = createCodexPermissionHandler({
      conversationId: CONVERSATION,
      permissionBus: bus,
      getSettings: () => ({ ...TURN_SETTINGS, generationMode: "vibe" }),
      getChanges: () => [],
      hostProjectRoot: TEST_PROJECT_ROOT,
      moduleRoots: [],
      getPendingMcpCalls: () => [],
    });
    const answer = await handler.handle({
      id: 0,
      method: CODEX_COMMAND_APPROVAL_METHOD,
      params: { command: COMMAND },
    });
    return (
      "decision" in answer &&
      answer.decision === CODEX_APPROVAL_DECISIONS.ACCEPT
    );
  },
};

async function askAndAnswer(
  ask: AskThroughBinding,
  t: TestBus,
  decision: PermissionDecisionValue,
  rule?: { kind: "command"; value: string },
): Promise<boolean> {
  const count = t.prompts.length + 1;
  const pending = ask(t.bus);
  const prompts = await t.waitForPrompts(count);
  const prompt = prompts.at(-1);
  if (prompt === undefined) throw new Error("expected a permission prompt");
  t.bus.resolvePermission({ requestId: prompt.requestId, decision, rule });
  return pending;
}

describe.each(PROVIDER_NAMES)("permission parity on %s", (provider) => {
  const ask = isAcpAgentName(provider)
    ? askThroughAcp
    : NATIVE_BINDINGS[provider];

  it("prompts once and allows on allow_once", async () => {
    const t = createTestBus({ timeoutMs: PROMPT_TIMEOUT_MS });
    const allowed = await askAndAnswer(ask, t, PERMISSION_DECISIONS.ALLOW_ONCE);
    expect(t.prompts).toHaveLength(1);
    expect(t.prompts[0]?.toolName).toBe(commandToolNameOf(provider));
    expect(t.prompts[0]?.args).toMatchObject({ command: COMMAND });
    expect(t.prompts[0]?.item).toEqual({ type: "command", command: COMMAND });
    expect(allowed).toBe(true);
  });

  it("refuses on deny", async () => {
    const t = createTestBus({ timeoutMs: PROMPT_TIMEOUT_MS });
    expect(await askAndAnswer(ask, t, PERMISSION_DECISIONS.DENY)).toBe(false);
  });

  it("stops prompting after a command rule", async () => {
    const t = createTestBus({ timeoutMs: PROMPT_TIMEOUT_MS });
    const first = await askAndAnswer(ask, t, PERMISSION_DECISIONS.ALLOW_RULE, {
      kind: "command",
      value: "rm -rf",
    });
    expect(first).toBe(true);
    expect(await ask(t.bus)).toBe(true);
    expect(t.prompts).toHaveLength(1);
  });

  it("refuses when the prompt times out unanswered", async () => {
    const t = createTestBus({ timeoutMs: PROMPT_TIMEOUT_MS });
    expect(await ask(t.bus)).toBe(false);
  });
});
