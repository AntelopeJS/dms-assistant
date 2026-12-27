import { Logging } from "@antelopejs/interface-core/logging";
import type { AssistantRights } from "../assistant/permission";
import { SIDECAR_LOG_PREFIX } from "../constants/sidecar";
import type { ChannelBridge } from "./bridge";

/** Reads what a stream's user may do now, nothing when they may no longer chat. */
export interface RightsSource {
  read(): Promise<AssistantRights | undefined>;
  /** How long between two reads. */
  intervalMs: number;
}

/**
 * Holds an open bridge to its user's current rights, read at each interval, so
 * a stream that posts nothing also ends once they changed. A stream whose
 * user's rights cannot be read ends too, without telling the sidecar that they
 * changed: opening the next one checks them. Returns what stops the reads.
 */
export function watchRights(
  bridge: Pick<ChannelBridge, "confirmRights" | "close">,
  source: RightsSource,
): () => void {
  let isWatching = true;
  let timer: NodeJS.Timeout | undefined;

  async function check(): Promise<void> {
    try {
      const rights = await source.read();
      if (!isWatching || !bridge.confirmRights(rights)) return;
      schedule();
    } catch (error) {
      Logging.Warn(
        `${SIDECAR_LOG_PREFIX} could not check the rights of an open stream's user:`,
        error,
      );
      if (isWatching) bridge.close();
    }
  }

  function schedule(): void {
    timer = setTimeout(() => void check(), source.intervalMs);
    timer.unref();
  }

  schedule();
  return () => {
    isWatching = false;
    clearTimeout(timer);
  };
}
