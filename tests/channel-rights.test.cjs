const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const decorators = require("@antelopejs/interface-database-decorators");
const { ImplementInterface } = require("@antelopejs/interface-core");
const { UserModel } = require("@antelopejs/interface-dms/auth/db");
const {
  RoleModel,
  TenantMemberModel,
} = require("@antelopejs/interface-dms/db");
const { GetPermission } = require("@antelopejs/interface-dms/permissions");
const {
  ApplyPermissionsResolvers,
} = require("@antelopejs/interface-dms/permissions-resolver");
const {
  ANALYST_RIGHTS,
  OWNER,
  actorOf,
  closeEverything,
  delay,
  dist,
  fakeContext,
  openOn,
  parseEvents,
  post,
  startSidecar,
  waitFor,
} = require("./helpers/channels.cjs");
const { openChannel } = require("../dist/channels/channel-service.js");
const { installRequireMocks } = require("./helpers/require-mocks.cjs");

/** @typedef {import("../dist/assistant/permission.js").AssistantRights} AssistantRights */

/** @type {AssistantRights} */
const BUILDER_RIGHTS = { isOwner: true, modes: ["builder", "analyst"] };
const MESSAGE = '{"type":"set_settings","mode":"auto"}';
const CHECK_MS = 20;
const SEVERAL_CHECKS_MS = 100;

afterEach(closeEverything);

void test("refuses a message once its user lost the owner flag, and ends the stream opened with it (fails a bridge that keeps the rights it was opened with)", async () => {
  const sidecar = await startSidecar();
  const opened = await openOn(sidecar, OWNER, undefined, {
    actor: BUILDER_RIGHTS,
  });
  const before = await post(
    opened.connectionId,
    MESSAGE,
    OWNER,
    BUILDER_RIGHTS,
  );
  assert.equal(before.getStatus(), 204);
  const after = await post(opened.connectionId, MESSAGE, OWNER, ANALYST_RIGHTS);
  assert.equal(after.getStatus(), 404);
  await waitFor(() => sidecar.closed === 1, "the socket to close");
  await waitFor(() => opened.output.ended, "the stream to end");
  assert.deepEqual(sidecar.received, [MESSAGE]);
  assert.deepEqual(
    sidecar.actors.map(({ isOwner, modes }) => ({ isOwner, modes })),
    [BUILDER_RIGHTS, ANALYST_RIGHTS],
  );
});

void test("answers a message authorized in another tenant as an unknown connection, and leaves the stream open (fails a bridge found by its user alone)", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(sidecar, OWNER, undefined, {
    actor: { tenantId: "tenant-a" },
  });
  const other = await post(connectionId, MESSAGE, OWNER, {
    tenantId: "tenant-b",
  });
  assert.equal(other.getStatus(), 404);
  const own = await post(connectionId, MESSAGE, OWNER, {
    tenantId: "tenant-a",
  });
  assert.equal(own.getStatus(), 204);
  await waitFor(
    () => sidecar.received.length === 1,
    "the tenant's own message",
  );
});

void test("ends an idle stream whose user lost the assistant permission, and tells the sidecar they have no mode left (fails a stream checked only when a message is posted)", async () => {
  const sidecar = await startSidecar();
  /** @type {AssistantRights | undefined} */
  let rights = ANALYST_RIGHTS;
  const opened = await openOn(sidecar, OWNER, undefined, {
    rights: { read: async () => rights, intervalMs: CHECK_MS },
  });
  await delay(SEVERAL_CHECKS_MS);
  assert.equal(opened.output.ended, false);
  rights = undefined;
  await waitFor(() => opened.output.ended, "the stream to end");
  await waitFor(() => sidecar.closed === 1, "the socket to close");
  assert.deepEqual(
    sidecar.actors.map(({ modes }) => modes),
    [["analyst"], []],
  );
  assert.deepEqual(
    parseEvents(opened.output.text).map(({ name }) => name),
    ["ready"],
  );
});

void test("ends a stream whose user's rights cannot be read, without telling the sidecar they changed (fails a check that takes a failure for a yes, or for a revocation)", async () => {
  const sidecar = await startSidecar();
  const opened = await openOn(sidecar, OWNER, undefined, {
    rights: {
      read: () => Promise.reject(new Error("the database is away")),
      intervalMs: CHECK_MS,
    },
  });
  await waitFor(() => opened.output.ended, "the stream to end");
  await waitFor(() => sidecar.closed === 1, "the socket to close");
  assert.equal(sidecar.actors.length, 1);
});

void test("never checks the rights of a stream whose browser left while it opened (fails a watch started after the bridge closed)", async () => {
  const sidecar = await startSidecar();
  const context = fakeContext();
  let reads = 0;
  const rights = {
    read: async () => {
      reads += 1;
      return ANALYST_RIGHTS;
    },
    intervalMs: CHECK_MS,
  };
  await openChannel(context.ctx, actorOf(OWNER), rights, async () => {
    const socket = await sidecar.connect();
    context.leave();
    return socket;
  });
  await waitFor(() => sidecar.closed === 1, "the socket to close");
  await delay(SEVERAL_CHECKS_MS);
  assert.equal(reads, 0);
});

void test("stops checking the rights of a stream its browser left (fails a timer that outlives the stream)", async () => {
  const sidecar = await startSidecar();
  let reads = 0;
  const opened = await openOn(sidecar, OWNER, undefined, {
    rights: {
      read: async () => {
        reads += 1;
        return ANALYST_RIGHTS;
      },
      intervalMs: CHECK_MS,
    },
  });
  await waitFor(() => reads > 0, "a first check");
  opened.leave();
  await waitFor(() => sidecar.closed === 1, "the socket to close");
  const readsAtTheEnd = reads;
  await delay(SEVERAL_CHECKS_MS);
  assert.equal(reads, readsAtTheEnd);
});

/** @typedef {(base: Set<string>) => Set<string>} PermissionsResolver */

/** @type {PermissionsResolver} */
const keepsEverything = (base) => base;
/** @type {PermissionsResolver} */
const removesWildcard = (base) => new Set([...base].filter((id) => id !== "*"));

/**
 * The rights read from a DMS that holds `state`, in development. The DMS's own
 * functions compute the permissions: from the owner flag or the one role the
 * member has, then through `resolver`. Each member read adds to `memberReads`.
 * @param {{ user?: { _id: string; owner?: boolean }; isAllowed?: boolean; permissions?: string[]; resolver?: PermissionsResolver; memberReads?: string[] }} state
 */
async function rightsIn({
  user,
  isAllowed = true,
  permissions = [],
  resolver = keepsEverything,
  memberReads = [],
}) {
  const file = dist("assistant/permission.js");
  void ImplementInterface(
    { ApplyPermissionsResolvers, GetPermission },
    {
      ApplyPermissionsResolvers: async (_userId, _tenantId, base) =>
        resolver(base),
      GetPermission: async () => undefined,
    },
  );
  const models = new Map([
    [UserModel, { get: async () => user }],
    [
      TenantMemberModel,
      {
        /** @param {string} userId */
        getByUser: async (userId) => {
          memberReads.push(userId);
          return { roleIds: ["r"] };
        },
      },
    ],
    [RoleModel, { getBy: async () => [{ permissions }] }],
  ]);
  const restoreRequire = installRequireMocks(
    new Map([
      ["../runtime-mode", { isDevelopment: async () => true }],
      [
        "@antelopejs/interface-database-decorators",
        {
          ...decorators,
          /** @param {unknown} model */
          GetModel: (model) => models.get(model),
        },
      ],
      [
        "@antelopejs/interface-dms/tenant-access",
        { CheckTenantAccess: async () => ({ allowed: isAllowed }) },
      ],
    ]),
  );
  try {
    delete require.cache[file];
    const {
      currentAssistantRights,
    } = require("../dist/assistant/permission.js");
    return await currentAssistantRights("user-1", "tenant-a");
  } finally {
    restoreRequire();
    delete require.cache[file];
  }
}

void test("reads no right for an account, a tenant access or a permission that is gone, and the owner flag as it is now (fails a read that skips one of the three)", async () => {
  const { ASSISTANT_PERMISSION_ID } = require("../dist/constants/assistant.js");
  const permissions = [ASSISTANT_PERMISSION_ID];
  const user = { _id: "user-1" };
  assert.deepEqual(await rightsIn({ user, permissions }), ANALYST_RIGHTS);
  assert.deepEqual(
    await rightsIn({ user: { ...user, owner: true }, permissions }),
    BUILDER_RIGHTS,
  );
  assert.equal(await rightsIn({ permissions }), undefined);
  assert.equal(
    await rightsIn({ user, permissions, isAllowed: false }),
    undefined,
  );
  assert.equal(await rightsIn({ user }), undefined);
});

void test("reads no member record for a platform owner, and still refuses one whose `*` a resolver removed (fails a read made for everyone, and an owner allowed without the resolvers)", async () => {
  const user = { _id: "user-1", owner: true };
  /** @type {string[]} */
  const memberReads = [];
  assert.equal(
    await rightsIn({ user, resolver: removesWildcard, memberReads }),
    undefined,
  );
  assert.deepEqual(await rightsIn({ user, memberReads }), BUILDER_RIGHTS);
  assert.deepEqual(memberReads, []);
});

void test("reads a member's record once and judges them by their role (fails a read skipped for everyone)", async () => {
  const { ASSISTANT_PERMISSION_ID } = require("../dist/constants/assistant.js");
  const user = { _id: "user-1", owner: false };
  /** @type {string[]} */
  const memberReads = [];
  const permissions = [ASSISTANT_PERMISSION_ID];
  assert.deepEqual(
    await rightsIn({ user, permissions, memberReads }),
    ANALYST_RIGHTS,
  );
  assert.deepEqual(memberReads, ["user-1"]);
  assert.equal(await rightsIn({ user, permissions: ["other"] }), undefined);
});
