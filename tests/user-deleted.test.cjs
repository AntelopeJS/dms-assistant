const assert = require("node:assert/strict");
const { after, beforeEach, test } = require("node:test");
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
const {
  setPromptStorePort,
  setTenantIdsPort,
} = require("../dist/prompts/store.js");
const { memoryPromptStore } = require("./helpers/prompt-store.cjs");

/** @type {ReturnType<typeof memoryPromptStore>} */
let savedPrompts = memoryPromptStore();
let leftEarlier = memoryPromptStore();

beforeEach(() => {
  reset();
  savedPrompts = memoryPromptStore();
  leftEarlier = memoryPromptStore();
  setPromptStorePort((tenantId) => {
    if (tenantId === "tenant-1") return savedPrompts;
    if (tenantId === "tenant-left") return leftEarlier;
    return memoryPromptStore();
  });
  setTenantIdsPort(async () => ["tenant-1", "tenant-left"]);
});

after(() => {
  setPromptStorePort(undefined);
  setTenantIdsPort(undefined);
});

/**
 * @param {string} id
 * @param {string} ownerId
 */
function savedPrompt(id, ownerId) {
  const at = new Date("2026-01-15T10:00:00Z");
  return {
    _id: id,
    revision: "r1",
    ownerId,
    name: id,
    text: "Weekly sales",
    schedule: null,
    nextRunAt: null,
    createdAt: at,
    updatedAt: at,
  };
}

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

void test("erases the prompts the deleted user saved in their workspace, schedules included, and keeps the other members' (fails a handler that leaves the user's saved prompts to run on)", async () => {
  answer("DELETE", "/conversations", 200, { deleted: [] });
  answer("POST", "/changes/erase-actor", 200, { erased: [] });
  await savedPrompts.insert(savedPrompt("mine", OWNER._id));
  await savedPrompts.insert(savedPrompt("theirs", "user-2"));
  await harness.routes.eraseDeletedUser(DELETED);
  assert.deepEqual([...savedPrompts.rows.keys()], ["theirs"]);
});

void test("erases the prompts the deleted user saved in a workspace they were removed from before, which the hook does not name (fails an erasure limited to the payload's workspaces)", async () => {
  answer("DELETE", "/conversations", 200, { deleted: [] });
  answer("POST", "/changes/erase-actor", 200, { erased: [] });
  await leftEarlier.insert(savedPrompt("paused-mine", OWNER._id));
  await leftEarlier.insert(savedPrompt("theirs", "user-2"));
  await harness.routes.eraseDeletedUser(DELETED);
  assert.deepEqual([...leftEarlier.rows.keys()], ["theirs"]);
});

void test("still asks the sidecar to erase when the saved prompts could not be erased, then throws (fails a handler that stops at the first erasure)", async () => {
  answer("DELETE", "/conversations", 200, { deleted: [] });
  answer("POST", "/changes/erase-actor", 200, { erased: [] });
  setPromptStorePort(() => ({
    ...memoryPromptStore(),
    removeByOwner: async () => {
      throw new Error("database down");
    },
  }));
  await assert.rejects(
    harness.routes.eraseDeletedUser(DELETED),
    /saved prompts \(database down\)/,
  );
  assert.equal(sidecar.requests.length, 2);
});
