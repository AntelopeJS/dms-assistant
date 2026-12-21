const path = require("node:path");
const { Hook } = require("@antelopejs/interface-dms/hooks");
const { interceptRequire } = require("./intercept-require.cjs");

/**
 * @typedef {object} ModuleRecords
 * @property {unknown[]} registrations - Each frontend module registered.
 * @property {unknown[]} sidecars - The options of each sidecar spawned.
 * @property {unknown[]} builders - The config each builder construct got.
 * @property {string[]} imported - Each registering module the module imported (`db`, `notifications`, `pages`, `routes`), in order.
 * @property {string[]} permissions - Each permission call, `register` or `unregister`, in order.
 * @property {{ name: string, handler: unknown }[]} hooks - Each DMS hook handler registered.
 * @property {string[]} savedPrompts - Each saved prompts' lifecycle call, `start` or `stop`, in order.
 */

/**
 * Loads the built module with its framework mocked, the mocks staying in place
 * until `restore()`, since the module imports its pages and routes when it is
 * constructed.
 *
 * @param {{ dev?: boolean }} [runtime] - Whether the project runs in development.
 * @returns {{ loaded: { construct: (config?: unknown) => Promise<void>, start: () => Promise<void>, destroy: () => Promise<void> }, records: ModuleRecords, restore: () => void }}
 */
function loadModule({ dev = true } = {}) {
  const filename = require.resolve("../../dist/index.js");
  /** @type {ModuleRecords} */
  const records = {
    registrations: [],
    sidecars: [],
    builders: [],
    imported: [],
    permissions: [],
    hooks: [],
    savedPrompts: [],
  };
  /** @type {Record<string, unknown>} */
  const mocks = {
    "@antelopejs/interface-dms/hooks": {
      Hook,
      /**
       * @param {string} name - The hook the handler is registered for.
       * @param {unknown} handler - The handler.
       */
      RegisterHook: (name, handler) => records.hooks.push({ name, handler }),
    },
    "./assistant/user-deleted": require("../../dist/assistant/user-deleted.js"),
    "@antelopejs/interface-dms/page": {
      /** @param {unknown} registration - The frontend module being registered. */
      AddFrontendModule: (registration) =>
        records.registrations.push(registration),
    },
    "@antelopejs/interface-core/logging": {
      Logging: { Error() {} },
    },
    "@antelopejs/interface-core/runtime": {
      GetRuntimeInfo: async () => ({
        dev,
        projectPath: "/app",
        env: "default",
      }),
    },
    "@antelopejs/interface-core/modules": {
      Events: { ModulesStarted: { register() {} } },
    },
    "./builder": {
      /** @param {unknown} config - The builder config the module constructs it with. */
      construct: async (config) => {
        records.builders.push(config);
      },
    },
    "./lifecycle/module-roots": {
      collectModuleRoots: () => ["fixture-module"],
    },
    "./lifecycle/skill-sources": {
      collectSkillSources: () => ["fixture-skills"],
    },
    "./lifecycle/production-profile": require("../../dist/lifecycle/production-profile.js"),
    "./lifecycle/spawn-sidecar": {
      /** @param {unknown} options - The options the sidecar is spawned with. */
      spawnSidecar: async (options) => {
        records.sidecars.push(options);
      },
    },
    "./logging/log-buffer": { startLogCapture() {} },
    "./assistant/permission": {
      registerAssistantPermission() {
        records.permissions.push("register");
      },
      unregisterAssistantPermission() {
        records.permissions.push("unregister");
      },
    },
    "./prompts/lifecycle": {
      startSavedPrompts() {
        records.savedPrompts.push("start");
      },
      async stopSavedPrompts() {
        records.savedPrompts.push("stop");
      },
    },
    "./channels/registry": { closeAllBridges() {} },
    "./lifecycle/reload-host": { closeReloadHost: async () => undefined },
    get "./db"() {
      if (!records.imported.includes("db")) records.imported.push("db");
      return {};
    },
    get "./prompts/notifications"() {
      if (!records.imported.includes("notifications")) {
        records.imported.push("notifications");
      }
      return {};
    },
    get "./pages"() {
      if (!records.imported.includes("pages")) records.imported.push("pages");
      return {};
    },
    get "./routes"() {
      if (!records.imported.includes("routes")) records.imported.push("routes");
      return {};
    },
    "./pages/environment": require("../../dist/pages/environment.js"),
    "./runtime-mode": { isDevelopment: async () => dev },
    "./dms-ai": require("../../dist/dms-ai.js"),
    "./frontend-module": require("../../dist/frontend-module.js"),
    "node:path": path,
    zod: require("zod"),
    "./constants/sidecar": require("../../dist/constants/sidecar.js"),
    "./config": require("../../dist/config.js"),
  };
  const restoreRequire = interceptRequire(mocks, true, module);
  delete require.cache[filename];
  const loaded = require("../../dist/index.js");
  return {
    loaded,
    records,
    restore() {
      restoreRequire();
      delete require.cache[filename];
    },
  };
}

module.exports = { loadModule };
