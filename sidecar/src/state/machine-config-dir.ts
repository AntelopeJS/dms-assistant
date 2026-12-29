import os from "node:os";
import path from "node:path";
import {
  APPDATA_ENV,
  CHATGPT_CONFIG_DIR_NAME,
  POSIX_CONFIG_DIR,
  XDG_CONFIG_HOME_ENV,
} from "../constants/chatgpt.js";
import { PLATFORM_WINDOWS } from "../constants/platform.js";

/**
 * The folder the sidecar keeps what belongs to the machine and not to a
 * project: `%APPDATA%\dms-assistant` on Windows, `$XDG_CONFIG_HOME/dms-assistant`
 * (or `~/.config/dms-assistant`) elsewhere.
 */
export function machineConfigDir(): string {
  const appData = process.env[APPDATA_ENV];
  if (process.platform === PLATFORM_WINDOWS && appData !== undefined) {
    return path.join(appData, CHATGPT_CONFIG_DIR_NAME);
  }
  const xdg = process.env[XDG_CONFIG_HOME_ENV];
  const base =
    xdg !== undefined && xdg !== ""
      ? xdg
      : path.join(os.homedir(), POSIX_CONFIG_DIR);
  return path.join(base, CHATGPT_CONFIG_DIR_NAME);
}
