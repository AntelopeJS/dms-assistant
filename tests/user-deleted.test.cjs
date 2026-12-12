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
  answer("POST", "/changes/erase-actor", 200, { erased: [] });
  await harness.routes.eraseDeletedUser(DELETED);
  assert.deepEqual(
    sidecar.requests
      .filter(({ path }) => path === "/conversations")
      .map(({ method, path, query }) => ({ method, path, query })),
    [{ method: "DELETE", path: "/conversations", query: { owner: OWNER._id } }],
  );
});

void test("asks the sidecar to erase the deleted user's id and email from the change sets (fails a handler that sends only the id, which misses sets recorded under the email)", async () => {
  answer("DELETE", "/conversations", 200, { deleted: [] });
  answer("POST", "/changes/erase-actor", 200, { erased: ["set-1"] });
  await harness.routes.eraseDeletedUser(DELETED);
  assert.deepEqual(
    sidecar.requests
      .filter(({ path }) => path === "/changes/erase-actor")
      .map(({ method, body }) => ({ method, body })),
    [{ method: "POST", body: { userId: OWNER._id, email: OWNER.email } }],
  );
});

void test("throws when the sidecar refuses the conversations, so the DMS logs what it kept (fails a handler that swallows the refusal)", async () => {
  answer("DELETE", "/conversations", 503, { message: "Not ready." });
  answer("POST", "/changes/erase-actor", 200, { erased: [] });
  await assert.rejects(
    harness.routes.eraseDeletedUser(DELETED),
    /conversations 503/,
  );
});

void test("throws when the sidecar refuses the change set erasure after deleting the conversations (fails a handler that checks only the first request)", async () => {
  answer("DELETE", "/conversations", 200, { deleted: ["conv-1"] });
  answer("POST", "/changes/erase-actor", 400, { message: "Name the user." });
  await assert.rejects(
    harness.routes.eraseDeletedUser(DELETED),
    /change sets 400/,
  );
  assert.equal(sidecar.requests.length, 2);
});
