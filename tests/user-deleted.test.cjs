const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const {
  OWNER,
  answer,
  reset,
  sidecar,
  useRouteHarness,
} = require("./helpers/route-harness.cjs");

/** @type {import("@antelopejs/interface-dms/hooks").UserDeletedHookPayload} */
const DELETED = {
  userId: OWNER._id,
  email: OWNER.email,
  tenantIds: ["tenant-1"],
  reason: "self",
};

const harness = useRouteHarness();

beforeEach(reset);

void test("asks the sidecar to delete every conversation the deleted user owns (fails a handler that names no owner, or another person)", async () => {
  answer("DELETE", "/conversations", 200, { deleted: ["conv-1"] });
  await harness.routes.eraseUserConversations(DELETED);
  assert.deepEqual(
    sidecar.requests.map(({ method, path, query }) => ({
      method,
      path,
      query,
    })),
    [{ method: "DELETE", path: "/conversations", query: { owner: OWNER._id } }],
  );
});

void test("throws when the sidecar refuses, so the DMS logs the conversations it kept (fails a handler that swallows the refusal)", async () => {
  answer("DELETE", "/conversations", 503, { message: "Not ready." });
  await assert.rejects(harness.routes.eraseUserConversations(DELETED));
});
