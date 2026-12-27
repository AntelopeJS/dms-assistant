import type {
  SDKMessage,
  SDKResultMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { EMPTY_TOKEN_USAGE, type TokenUsage } from "../../state/types.js";
import { extractTokenUsage } from "./adapter.js";

type Combine = (left: number, right: number) => number;

function combine(
  left: TokenUsage,
  right: TokenUsage,
  each: Combine,
): TokenUsage {
  const inputTokens = each(left.inputTokens, right.inputTokens);
  const outputTokens = each(left.outputTokens, right.outputTokens);
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    cacheReadTokens: each(left.cacheReadTokens, right.cacheReadTokens),
  };
}

const plus: Combine = (left, right) => left + right;
const minus: Combine = (left, right) => left - right;

function runningTotal(result: SDKResultMessage): TokenUsage {
  return Object.values(result.modelUsage ?? {}).reduce((total, model) => {
    const inputTokens =
      model.inputTokens +
      model.cacheCreationInputTokens +
      model.cacheReadInputTokens;
    return combine(
      total,
      {
        inputTokens,
        outputTokens: model.outputTokens,
        totalTokens: inputTokens + model.outputTokens,
        cacheReadTokens: model.cacheReadInputTokens,
      },
      plus,
    );
  }, EMPTY_TOKEN_USAGE);
}

/** Reads what a message of the session's stream adds to its usage: null for any message but a result. */
export type UsageMeter = (message: SDKMessage) => TokenUsage | null;

/**
 * The usage of one session, sub-agents included. A result's own `usage` leaves
 * them out; its `modelUsage` has them, as a running total that goes on when a
 * query resumes the session. Each result therefore adds the difference with
 * what is already counted, and never less than its own usage.
 *
 * A session that opens on a resumed one starts from a total nobody here saw:
 * its first result adds its own usage alone, which leaves out the sub-agents of
 * that turn rather than count earlier turns again.
 */
export function createUsageMeter(isResumed: boolean): UsageMeter {
  let counted = isResumed ? null : EMPTY_TOKEN_USAGE;
  return (message) => {
    const own = extractTokenUsage(message);
    if (own === null || message.type !== "result") return own;
    const running = runningTotal(message);
    if (counted === null && running.totalTokens === 0) return own;
    const before = counted ?? combine(running, own, minus);
    const added = combine(own, combine(running, before, minus), Math.max);
    counted = combine(running, combine(before, added, plus), Math.max);
    return added;
  };
}
