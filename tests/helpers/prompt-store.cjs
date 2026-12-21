const { randomUUID } = require("node:crypto");
const { DuplicatePromptNameError } = require("../../dist/prompts/store.js");

/**
 * @typedef {import("../../dist/prompts/store.js").SavedPromptRecord} SavedPromptRecord
 * @typedef {import("../../dist/prompts/store.js").PromptStore} PromptStore
 * @typedef {import("../../dist/prompts/store.js").LeaseStore} LeaseStore
 * @typedef {NonNullable<Awaited<ReturnType<LeaseStore["read"]>>>} LeaseRecord
 */

/**
 * @template T
 * @param {T} value
 * @returns {T}
 */
function copy(value) {
  return structuredClone(value);
}

/**
 * One tenant's saved prompts in memory, with the database's guarantees: a
 * swap applies only on the revision it expects and installs a fresh one, and
 * a member's names are unique.
 *
 * @returns {PromptStore & { rows: Map<string, SavedPromptRecord>, swaps: number }}
 */
function memoryPromptStore() {
  /** @type {Map<string, SavedPromptRecord>} */
  const rows = new Map();
  /**
   * @param {string} ownerId
   * @param {string} name
   * @param {string} exceptId
   */
  const nameTaken = (ownerId, name, exceptId) =>
    [...rows.values()].some(
      (row) =>
        row.ownerId === ownerId && row.name === name && row._id !== exceptId,
    );
  const store = {
    rows,
    swaps: 0,
    listAll: async () => [...rows.values()].map(copy),
    /** @param {string} ownerId */
    listByOwner: async (ownerId) =>
      [...rows.values()].filter((row) => row.ownerId === ownerId).map(copy),
    /** @param {string} id */
    get: async (id) => (rows.has(id) ? copy(rows.get(id)) : undefined),
    /** @param {SavedPromptRecord} record */
    insert: async (record) => {
      if (nameTaken(record.ownerId, record.name, record._id)) {
        throw new DuplicatePromptNameError();
      }
      rows.set(record._id, copy(record));
    },
    /**
     * @param {string} id
     * @param {string} expected
     * @param {Partial<SavedPromptRecord>} patch
     */
    swap: async (id, expected, patch) => {
      const row = rows.get(id);
      if (row === undefined || row.revision !== expected) return false;
      if (patch.name !== undefined && nameTaken(row.ownerId, patch.name, id)) {
        throw new DuplicatePromptNameError();
      }
      store.swaps += 1;
      rows.set(id, { ...row, ...copy(patch), revision: randomUUID() });
      return true;
    },
    /** @param {string} id */
    remove: async (id) => rows.delete(id),
    /** @param {string} ownerId */
    removeByOwner: async (ownerId) => {
      for (const [id, row] of rows)
        if (row.ownerId === ownerId) rows.delete(id);
    },
    /** @param {Date} now */
    listDue: async (now) =>
      [...rows.values()]
        .filter(
          (row) =>
            row.nextRunAt !== null &&
            new Date(row.nextRunAt).getTime() <= now.getTime(),
        )
        .map(copy),
  };
  return store;
}

/**
 * The lease row in memory, swapped on its revision.
 *
 * @returns {LeaseStore & { row: LeaseRecord | undefined }}
 */
function memoryLeaseStore() {
  const lease = {
    /** @type {LeaseRecord | undefined} */
    row: undefined,
    read: async () => (lease.row === undefined ? undefined : copy(lease.row)),
    /** @param {LeaseRecord} record */
    create: async (record) => {
      if (lease.row !== undefined) return false;
      lease.row = copy(record);
      return true;
    },
    /**
     * @param {string} expected
     * @param {Omit<LeaseRecord, "revision">} patch
     */
    swap: async (expected, patch) => {
      if (lease.row?.revision !== expected) return false;
      lease.row = { ...copy(patch), revision: randomUUID() };
      return true;
    },
  };
  return lease;
}

module.exports = { memoryLeaseStore, memoryPromptStore };
