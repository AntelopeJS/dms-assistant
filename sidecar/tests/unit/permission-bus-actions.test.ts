import { describe, expect, it, vi } from "vitest";
import type { McpToolItem } from "../../src/agent/tool-items.js";
import { createActionConfirmation } from "../../src/agent/action-confirmation.js";
import { DMS_ACTION_PREVIEW_META_KEY } from "../../src/constants/analyst.js";
import { PERMISSION_DECISIONS } from "../../src/constants/permissions.js";
import type { ActionPreviewType } from "../../src/protocol/action-preview.js";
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
  table: { title: "Orders", location: "/api/sales" },
  rows: { count: 1, named: [{ id: "r1", label: "Order 1" }] },
};

const EXECUTE_ITEM: McpToolItem = {
  type: "mcp_tool",
  server: "dms-assistant",
  tool: "execute_action",
  args: { proposalId: "p-1" },
};

function actionRequest(action: Omit<ActionPreviewType, "type"> = ACTION) {
  return {
    conversationId: "conv-1",
    toolName: "mcp__dms-assistant__execute_action",
    args: { proposalId: "p-1" },
    item: EXECUTE_ITEM,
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
      summary: "Edit on Sales · Orders",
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
      item: { type: "command", command: "pnpm test" },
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
        table: { ...ACTION.table, title: "$page.sales.table" },
      }),
    );
    const [prompt] = await t.waitForPrompts(1);
    expect(prompt?.summary).toBe("edit on /sales");
    t.bus.cancelConversation("conv-1");
  });
});

describe("a dashboard action's card and answer", () => {
  it("names the table by its title in the summary, never by its internal id: a bus that used the id would show `content`", async () => {
    const t = createTestBus({ timeoutMs: 5_000 });
    void t.bus.requestPermission(
      actionRequest({
        ...ACTION,
        table: { ...ACTION.table, title: "Orders" },
      }),
    );
    void t.bus.requestPermission(
      actionRequest({
        ...ACTION,
        table: { ...ACTION.table, title: "$page.sales.table" },
      }),
    );
    const prompts = await t.waitForPrompts(2);
    expect(prompts.map((prompt) => prompt.summary)).toEqual([
      "Edit on Sales · Orders",
      "Edit on Sales",
    ]);
    t.bus.cancelConversation("conv-1");
  });

  it("carries the dialog's values and the table's title to the card: a schema that stripped them would show the member less than they confirm", async () => {
    const t = createTestBus({ timeoutMs: 5_000 });
    const action = {
      ...ACTION,
      table: { ...ACTION.table, title: "Orders" },
      fields: [{ id: "reason", label: "Reason", value: "Duplicate" }],
    };
    const confirm = createActionConfirmation(t.bus, "conv-1");
    void confirm(
      {
        message: "Archive?",
        requestedSchema: { type: "object", properties: {} },
        meta: { [DMS_ACTION_PREVIEW_META_KEY]: action },
      },
      { userId: "ada", tenantId: "t1", memberToken: "dmsm_ada" },
    );
    const [prompt] = await t.waitForPrompts(1);
    expect(prompt?.preview).toEqual({ type: "action", ...action });
    t.bus.cancelConversation("conv-1");
  });

  it("shows the card of a preview as the DMS sends it, with a translated field's change per language: a schema that asked for a table id the DMS never sends would decline every action, and one that stripped `language` would show identical changes", async () => {
    const t = createTestBus({ timeoutMs: 5_000 });
    const shown = {
      ...ACTION,
      table: { title: "Orders", location: "/api/orders" },
      diff: [
        {
          rowId: "r1",
          label: "Order 1",
          changes: [
            { field: "title", language: "en", before: "Old", after: "New" },
            { field: "title", language: "fr", before: null, after: "Neuf" },
          ],
        },
      ],
    };
    const confirm = createActionConfirmation(t.bus, "conv-1");
    void confirm(
      {
        message: "Edit?",
        requestedSchema: { type: "object", properties: {} },
        meta: {
          [DMS_ACTION_PREVIEW_META_KEY]: {
            code: "confirmation_required",
            ...shown,
          },
        },
      },
      { userId: "ada", tenantId: "t1", memberToken: "dmsm_ada" },
    );
    const [prompt] = await t.waitForPrompts(1);
    expect(prompt?.preview).toEqual({ type: "action", ...shown });
    t.bus.cancelConversation("conv-1");
  });

  it("records the member's answer on the call it was asked for: a confirmation that dropped the call id would leave the call audited without the member's decision", async () => {
    const t = createTestBus({ timeoutMs: 5_000 });
    const confirm = createActionConfirmation(t.bus, "conv-1");
    const answer = confirm(
      {
        message: "Edit?",
        requestedSchema: { type: "object", properties: {} },
        meta: { [DMS_ACTION_PREVIEW_META_KEY]: ACTION },
      },
      { userId: "ada", tenantId: "t1", memberToken: "dmsm_ada" },
      "call-7",
    );
    const [prompt] = await t.waitForPrompts(1);
    t.bus.resolvePermission({
      requestId: prompt?.requestId ?? "",
      decision: PERMISSION_DECISIONS.DENY,
      answeredBy: "ada",
    });
    expect(await answer).toEqual({ action: "decline" });
    expect(t.decisions).toMatchObject([
      { callId: "call-7", outcome: { isAllowed: false } },
    ]);
  });
});
