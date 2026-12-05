import { GetRuntimeInfo } from "@antelopejs/interface-core/runtime";

let development: Promise<boolean> | undefined;

/**
 * Whether the project runs in development, as the core reports it: true under
 * `ajs project run`, false under `ajs project start`. Memoized, since it cannot
 * change within a process; read on demand, so a hot-reloaded module instance
 * answers before its `start()` runs.
 */
export function isDevelopment(): Promise<boolean> {
  development ??= GetRuntimeInfo().then(({ dev }) => dev);
  return development;
}
