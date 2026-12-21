const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const { setPromptStorePort } = require("../dist/prompts/store.js");
const {
  eraseSavedPromptsOf,
  exportSavedPrompts,
} = require("../dist/prompts/user-data.js");
const { createPromptService } = require("../dist/prompts/service.js");
const { z } = require("zod");
const { memoryPromptStore } = require("./helpers/prompt-store.cjs");

const ExportSchema = z.object({
  savedPrompts: z.array(
    z.looseObject({
      _id: z.string(),
      ownerId: z.string(),
      name: z.string(),
      schedule: z.object({ frequency: z.string() }),
    }),
  ),
});

const NOW = new Date("2026-01-15T10:17:00Z");
const DAILY = { frequency: "daily", time: "09:00" };

/** Each tenant's store in memory, created on first use, as the module's port. */
function useMemoryTenants() {
  /** @type {Map<string, ReturnType<typeof memoryPromptStore>>} */
  const tenants = new Map();
  /** @param {string} tenantId */
  const storeFor = (tenantId) => {
    const store = tenants.get(tenantId) ?? memoryPromptStore();
    tenants.set(tenantId, store);
    return store;
  };
  setPromptStorePort(storeFor);
  const service = createPromptService({ now: () => NOW });
  return {
    storeFor,
    /**
     * @param {string} userId
     * @param {string} tenantId
     * @param {string} name
     */
    save: (userId, tenantId, name) =>
      service.create(
        { userId, tenantId, timeZone: "UTC" },
        { name, text: `Report ${name}`, schedule: DAILY },
      ),
    /** @param {string} tenantId */
    names: async (tenantId) =>
      (await storeFor(tenantId).listAll()).map(
        ({ ownerId, name }) => `${ownerId}:${name}`,
      ),
  };
}

afterEach(() => setPromptStorePort(undefined));

void test("erases the deleted user's saved prompts and schedules in every workspace named, and only theirs (fails an erasure that stops at the first workspace or removes another member's prompts)", async () => {
  const tenants = useMemoryTenants();
  await tenants.save("alice", "acme", "Sales");
  await tenants.save("bob", "acme", "Sales");
  await tenants.save("alice", "globex", "Stock");
  await tenants.save("alice", "initech", "Churn");

  await eraseSavedPromptsOf("alice", ["acme", "globex"]);

  assert.deepEqual(await tenants.names("acme"), ["bob:Sales"]);
  assert.deepEqual(await tenants.names("globex"), []);
  assert.deepEqual(await tenants.names("initech"), ["alice:Churn"]);
});

void test("exports every saved prompt of the workspace with its owner and schedule, under the module's id, without the write revision (fails an export that leaves out another member's prompts or a schedule)", async () => {
  const tenants = useMemoryTenants();
  const alice = await tenants.save("alice", "acme", "Sales");
  const bob = await tenants.save("bob", "acme", "Stock");
  await tenants.save("carol", "globex", "Churn");

  const contribution = await exportSavedPrompts("acme");

  assert.equal(contribution.moduleId, "dms-assistant");
  const exported = ExportSchema.parse(
    JSON.parse(JSON.stringify(contribution.data)),
  ).savedPrompts;
  assert.deepEqual(
    exported.map((prompt) => `${prompt._id}:${prompt.ownerId}:${prompt.name}`),
    [`${alice._id}:alice:Sales`, `${bob._id}:bob:Stock`],
  );
  for (const prompt of exported) {
    assert.equal(prompt.schedule.frequency, "daily");
    assert.equal("revision" in prompt, false);
  }
});
