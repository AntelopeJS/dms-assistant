import { z } from "zod";
import {
  CHANNEL_DRAIN_POLL_INTERVAL_MS,
  CHANNEL_DRAIN_TIMEOUT_MS,
  SIDECAR_BUSY_PATH,
} from "../constants/channels";
import { isSidecarRunning } from "../lifecycle/spawn-sidecar";
import { readSidecar } from "../sidecar/http-client";
import { closeAllBridges } from "./registry";

const BusySchema = z.object({ isBusy: z.boolean() });

/** False without a sidecar: asking would start one. */
async function isTurnRunning(): Promise<boolean> {
  if (!isSidecarRunning()) return false;
  const { isBusy } = await readSidecar(SIDECAR_BUSY_PATH, BusySchema, {
    isBusy: false,
  });
  return isBusy;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Ends every browser stream, which would otherwise keep the server's
 * connections open until the core stops waiting for them. The core stops the
 * sidecar right after, so a turn that still runs keeps its stream, and the
 * sidecar, for as long as the core waits.
 */
export async function drainBridges(): Promise<void> {
  const polls = Math.ceil(
    CHANNEL_DRAIN_TIMEOUT_MS / CHANNEL_DRAIN_POLL_INTERVAL_MS,
  );
  for (let poll = 0; poll < polls && (await isTurnRunning()); poll += 1) {
    await delay(CHANNEL_DRAIN_POLL_INTERVAL_MS);
  }
  closeAllBridges();
}
