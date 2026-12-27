import { describe, expect, it } from "vitest";
import { createMemberCredential } from "../../src/server/member-credential.js";
import { renewTurnCredentials } from "../../src/server/turn-credentials.js";

const SHORT_WAIT_MS = 20;

describe("a socket's member credential", () => {
  it("asks the backend for the scope and settles once a token of that scope came (fails a credential that settles on any token)", async () => {
    const sent: string[] = [];
    const credential = createMemberCredential((frame) => sent.push(frame));
    credential.receive("dmsm_1", "read");
    const granted = credential.request("read-write");
    expect(sent).toEqual([
      JSON.stringify({ type: "member_token_request", scope: "read-write" }),
    ]);
    credential.receive("dmsm_2", "read");
    credential.receive("dmsm_3", "read-write");
    expect(await granted).toBe(true);
    expect(credential.token).toBe("dmsm_3");
  });

  it("tells the chat whether Analyst may act only when that changes (fails a credential that never tells it, so the empty chat keeps saying Analyst changes nothing)", () => {
    const sent: string[] = [];
    const credential = createMemberCredential((frame) => sent.push(frame));
    credential.noteCanAct(true);
    credential.noteCanAct(true);
    credential.noteCanAct(false);
    expect(sent).toEqual([
      JSON.stringify({ type: "analyst_actions", canAct: true }),
      JSON.stringify({ type: "analyst_actions", canAct: false }),
    ]);
  });

  it("gives up when no token of the scope comes in time, and reads a token sent without a scope as read-only (fails a credential that waits forever, holding the turn)", async () => {
    const credential = createMemberCredential(() => undefined, SHORT_WAIT_MS);
    credential.receive("dmsm_1", undefined);
    expect(credential.scope).toBe("read");
    expect(await credential.request("read-write")).toBe(false);
  });
});

describe("the credential of a turn whose page closed", () => {
  it.each([
    [true, ["read-write"]],
    [false, []],
  ])(
    "asks the new page for a token that writes when the turn had one and still runs: %s (fails a turn that can no longer act after a reload, or an idle conversation that asks for more than it needs)",
    (isRunning, scopes) => {
      const ada = {
        userId: "ada",
        name: "Ada",
        tenantId: "default",
        isOwner: false,
        modes: ["analyst" as const],
      };
      const closed = createMemberCredential(() => undefined);
      closed.receive("dmsm_old", "read-write");
      const sent: string[] = [];
      const reloaded = createMemberCredential((frame) => sent.push(frame));
      reloaded.receive("dmsm_new", "read");
      const turnCredentials = new Map([["conv-a", closed]]);
      renewTurnCredentials({
        connections: new Set([{ actor: ada, credential: reloaded }]),
        turnActors: new Map([["conv-a", ada]]),
        turnCredentials,
        turns: { isRunning: () => isRunning },
      });
      expect(turnCredentials.get("conv-a")).toBe(reloaded);
      expect(sent).toEqual(
        scopes.map((scope) =>
          JSON.stringify({ type: "member_token_request", scope }),
        ),
      );
    },
  );
});
