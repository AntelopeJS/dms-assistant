const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { test } = require("node:test");
const { z } = require("zod");
const decorators = require("@antelopejs/interface-database-decorators");
const {
  assertUserDataContract,
} = require("@antelopejs/interface-dms/user-data-contract");

const DIST = path.resolve(__dirname, "../dist") + path.sep;
/** The entry and what `construct` imports: every file whose decorators register. */
const CONSTRUCT_GRAPH = ["index.js", "pages/index.js", "routes/index.js"];

const RequireMethod = z.instanceof(Function);

/**
 * Loads the module's construct-time graph and returns each table class its own
 * files register with `@RegisterTable`; the DMS tables it imports are not its.
 *
 * @returns {(typeof decorators.Table)[]} The module's tables.
 */
function loadModuleTables() {
  /** @type {(typeof decorators.Table)[]} */
  const tables = [];
  const recording = {
    ...decorators,
    /** @type {typeof decorators.RegisterTable} */
    RegisterTable: (tableName, schemaName) => {
      const register = decorators.RegisterTable(tableName, schemaName);
      return (table) => {
        tables.push(table);
        register(table);
      };
    },
  };
  const originalRequire = RequireMethod.parse(
    Object.getOwnPropertyDescriptor(Module.prototype, "require")?.value,
  );
  /**
   * @this {Module}
   * @param {string} request - The specifier being required.
   * @returns {unknown} The recording decorators for the module's own files, else the real module.
   */
  Module.prototype.require = function (request) {
    return request === "@antelopejs/interface-database-decorators" &&
      this.filename.startsWith(DIST)
      ? recording
      : originalRequire.call(this, request);
  };
  try {
    for (const file of CONSTRUCT_GRAPH) require(DIST + file);
  } finally {
    Module.prototype.require = originalRequire;
  }
  return tables;
}

void test('keeps nothing about users: userData "none" over the tables the module registers; fails a module that registers a table, or a USER_DELETED handler or tenant export contributor that throws', async () => {
  const tables = loadModuleTables();
  assert.deepEqual(
    tables.map((table) => table.name),
    [],
    'A table holds user data: declare userData "erased" with a Hook.USER_DELETED handler, and run the contract against the live stack of the integration suite.',
  );
  await assertUserDataContract({ userData: "none", tables });
});
