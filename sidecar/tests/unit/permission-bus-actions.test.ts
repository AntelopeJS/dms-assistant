import { describe, expect, it, vi } from "vitest";
import { PERMISSION_DECISIONS } from "../../src/constants/permissions.js";
import { createTestBus } from "../helpers/permission-bus.js";

const ACTION = {
  proposalId: "p-1",
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  action: {
    id: "/sales#content#edit",
    label: "Edit",
    kind: "edit",
    destructive: false,
  },
  page: { path: "/sales", title: "Sales" },
  table: { id: "content", location: "/api/sales" },
  rows: { count: 1, named: [{ id: "r1", label: "Order 1" }] },
};

function actionRequest(action: typeof ACTION = ACTION) {
  return {
    conversationId: "conv-1",
    toolName: "mcp__dms-assistant__execute_action",
    args: { proposalId: "p-1" },
    action,
    answerableBy: "ada",
  };
}

describe("a dashboard action's approval request", () => {
  it("always asks, offers no rule and shows the DMS's preview: a bus that described it as a generic call would offer rules", async () => {
    const t = createTestBus({ timeoutMs: 5_000 });
    void t.bus.requestPermission(actionRequest());
    const [prompt] = await t.waitForPrompts(1);
    expect(prompt).toMatchObject({
      alwaysAsk: true,
      ruleOptions: [],
      answerableBy: "ada",
      summary: "Edit on Sales",
      preview: { type: "action", ...ACTION },
    });
    t.bus.cancelConversation("conv-1");
  });

  it("is settled only by the user it names: a bus that took any answer would let another user confirm", async () => {
    const t = createTestBus({ timeoutMs: 5_000 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pending = t.bus.requestPermission(actionRequest());
    const [prompt] = await t.waitForPrompts(1);
    const requestId = prompt?.requestId ?? "";
    expect(t.bus.answerableBy(requestId)).toBe("ada");
    t.bus.resolvePermission({
      requestId,
      decision: PERMISSION_DECISIONS.ALLOW_ONCE,
      answeredBy: "owner",
    });
    t.bus.resolvePermission({
      requestId,
      decision: PERMISSION_DECISIONS.ALLOW_ONCE,
    });
    expect(t.bus.countPending("conv-1")).toBe(1);
    t.bus.resolvePermission({
      requestId,
      decision: PERMISSION_DECISIONS.ALLOW_ONCE,
      answeredBy: "ada",
      confirmText: "EDIT",
    });
    expect(await pending).toEqual({
      isAllowed: true,
      allowedBy: "approved",
      confirmText: "EDIT",
    });
    warn.mockRestore();
  });

  it("leaves a request raised for no one to Builder: a bus that took an Analyst-only user's answer would let them approve a Builder call", async () => {
    const t = createTestBus({ timeoutMs: 5_000 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    void t.bus.requestPermission({
      conversationId: "conv-1",
      toolName: "Bash",
      args: { command: "pnpm test" },
    });
    const [prompt] = await t.waitForPrompts(1);
    t.bus.resolvePermission({
      requestId: prompt?.requestId ?? "",
      decision: PERMISSION_DECISIONS.ALLOW_ONCE,
      answeredBy: "ada",
      mayAnswerAny: false,
    });
    expect(t.bus.countPending("conv-1")).toBe(1);
    t.bus.cancelConversation("conv-1");
    warn.mockRestore();
  });

  it("expires with the DMS's proposal when that ends first: a bus that kept the card for its own timeout would let the user confirm a proposal the DMS already dropped", async () => {
    const t = createTestBus({ timeoutMs: 5_000 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const expiresAt = new Date(Date.now() + 40).toISOString();
    const outcome = t.bus.requestPermission(
      actionRequest({ ...ACTION, expiresAt }),
    );
    const [prompt] = await t.waitForPrompts(1);
    expect(prompt?.expiresAtMs).toBe(Date.parse(expiresAt));
    expect(await outcome).toMatchObject({
      isAllowed: false,
      allowedBy: "expired",
    });
    warn.mockRestore();
  });

  it("keeps translation keys out of the summary an expired card and Ask again show: a bus that copied the labels would show raw `$` keys", async () => {
    const t = createTestBus({ timeoutMs: 5_000 });
    void t.bus.requestPermission(
      actionRequest({
        ...ACTION,
        action: { ...ACTION.action, label: "$page.sales.actions.edit" },
        page: { path: "/sales", title: "$page.sales.title" },
      }),
    );
    const [prompt] = await t.waitForPrompts(1);
    expect(prompt?.summary).toBe("edit on /sales");
    t.bus.cancelConversation("conv-1");
  });
});
