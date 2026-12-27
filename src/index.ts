import { Logging } from "@antelopejs/interface-core/logging";
import { Events } from "@antelopejs/interface-core/modules";
import { GetRuntimeInfo } from "@antelopejs/interface-core/runtime";
import { Hook, RegisterHook } from "@antelopejs/interface-dms/hooks";
import { AddFrontendModule } from "@antelopejs/interface-dms/page";
import { construct as constructBuilder } from "./builder";
import { drainBridges } from "./channels/drain";
import { closeAllBridges } from "./channels/registry";
import { type AIConfig, getConfig, resolveConfig, setConfig } from "./config";
import { SIDECAR_LOG_PREFIX } from "./constants/sidecar";
import { readDmsAiConfig } from "./dms-ai";
import { collectModuleRoots } from "./lifecycle/module-roots";
import { syncProjectMcpJson } from "./lifecycle/project-mcp-json";
import { closeReloadHost } from "./lifecycle/reload-host";
import { collectSkillSources } from "./lifecycle/skill-sources";
import {
  assertProductionProvider,
  productionProfile,
} from "./lifecycle/production-profile";
import { spawnSidecar } from "./lifecycle/spawn-sidecar";
import { startLogCapture } from "./logging/log-buffer";
import {
  registerAssistantPermission,
  unregisterAssistantPermission,
} from "./assistant/permission";
import { eraseDeletedUser } from "./assistant/user-deleted";
import { setPagesEnvironment } from "./pages/environment";
import { isDevelopment } from "./runtime-mode";
import { frontendModule } from "./frontend-module";

export type { AIConfig } from "./config";
export type { BuilderApiConfig, DmsBuilderConfig } from "./builder";

/** Whether this instance loaded: a production project with the assistant off in the DMS loads nothing. */
let isActive = false;
let hasPermission = false;

/**
 * Loads the module unless the project runs in production with the assistant
 * off in the DMS (`analyst: false`): then it registers no page, no route, no
 * permission, no frontend and no sidecar. The decorators of the pages and the
 * routes register as those modules are imported, so they are imported here,
 * once the module knows it is active and what its pages depend on.
 */
export async function construct(config?: AIConfig): Promise<void> {
  const resolved = resolveConfig(config);
  setConfig(resolved);
  const [dev, dms] = await Promise.all([isDevelopment(), readDmsAiConfig()]);
  isActive = dev || dms.analyst !== false;
  if (!isActive) return;
  if (!dev) assertProductionProvider(resolved, dms.subscription);
  setPagesEnvironment({
    development: dev,
    subscription: dev ? "machine" : dms.subscription,
  });
  await constructBuilder(resolved.builder);
  await import("./pages");
  await import("./routes");
}

/**
 * Spawns the sidecar from start(), not module load: by now every module is
 * loaded, so interface-core can report their on-disk roots and declared skills
 * authoritatively.
 */
export async function start() {
  if (!isActive) return;
  startLogCapture();
  const { dev, projectPath } = await GetRuntimeInfo();
  if (dev) {
    Events.ModulesStarted.register(() => {
      void syncProjectMcpJson(projectPath);
    });
  }
  registerAssistantPermission();
  hasPermission = true;
  RegisterHook(Hook.USER_DELETED, eraseDeletedUser);
  await AddFrontendModule(frontendModule());
  const hostProjectRoot = projectPath;
  const [moduleRoots, skillDirs] = await Promise.all([
    collectModuleRoots(),
    collectSkillSources(hostProjectRoot),
  ]);
  const config = getConfig();
  const { subscription } = await readDmsAiConfig();
  const launch: Parameters<typeof spawnSidecar>[0] = {
    hostProjectRoot,
    moduleRoots,
    skillDirs,
    builderEnabled: true,
  };
  if (config.backendUrl !== undefined) launch.backendUrl = config.backendUrl;
  if (!dev) launch.productionProfile = productionProfile(config, subscription);
  void spawnSidecar(launch).catch((err: unknown) => {
    Logging.Error(`${SIDECAR_LOG_PREFIX} spawn failed:`, err);
  });
}

/** Runs before the core stops the modules, on a restart as on a production deploy. */
export async function drain(): Promise<void> {
  await drainBridges();
}

/**
 * Ends every browser stream and sidecar socket this instance bridged, and
 * withdraws the assistant permission. A hot
 * reload replaces the module with a fresh copy, so anything left open here would
 * outlive it; the browser reconnects to the new instance on its own.
 */
export async function destroy(): Promise<void> {
  closeAllBridges();
  await closeReloadHost();
  if (hasPermission) unregisterAssistantPermission();
  hasPermission = false;
  isActive = false;
}
