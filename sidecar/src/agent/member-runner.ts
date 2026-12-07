import { RUNNER_CLOSED_MESSAGE } from "../constants/agent.js";
import { MEMBER_CREDENTIAL_MISSING_MESSAGE } from "../constants/analyst.js";
import type { MemberAiCredential } from "../protocol/messages.js";
import type { AppSettings } from "../state/settings-types.js";
import {
  NATIVE_PROVIDER_NAMES,
  type NativeProviderName,
} from "../state/types.js";
import { createDisposalTracker } from "./disposals.js";
import type { AgentRunner } from "./runner.js";
import type { RunnerError } from "./runner-events.js";
import {
  type ProviderRunnerFactory,
  type UnavailableReason,
  unavailableError,
} from "./switching-runner.js";

export interface MemberRunnerDeps {
  factories: Record<NativeProviderName, ProviderRunnerFactory>;
  settings: AppSettings;
  unavailableReason: UnavailableReason;
  /** Called with the member's credential before every turn it runs. */
  onCredential: (
    conversationId: string,
    credential: MemberAiCredential,
  ) => void;
}

/**
 * The runner of turns that run on a member's own subscription. Each turn
 * names its provider through the credential it carries, so two members on two
 * providers run side by side, each on a runner of its own provider that stays
 * up: no setting selects the provider, and nothing falls back to the machine's
 * credential or to another provider. A turn with no credential never starts.
 */
export function createMemberRunner(deps: MemberRunnerDeps): AgentRunner {
  const runners = new Map<NativeProviderName, AgentRunner>();
  const holders = new Map<string, NativeProviderName>();
  const disposals = createDisposalTracker();
  let settings = deps.settings;
  let isClosed = false;

  const runnerFor = (name: NativeProviderName): AgentRunner => {
    if (isClosed) throw new Error(RUNNER_CLOSED_MESSAGE);
    const known = runners.get(name);
    if (known !== undefined) return known;
    const reason = deps.unavailableReason(name);
    if (reason !== undefined) throw unavailableError(name, reason);
    const built = deps.factories[name](settings);
    runners.set(name, built);
    return built;
  };
  const each = (act: (runner: AgentRunner) => void): void => {
    for (const runner of runners.values()) act(runner);
  };

  async function* start(
    message: string,
    ctx: Parameters<AgentRunner["start"]>[1],
  ) {
    const { conversationId, memberCredential } = ctx;
    if (memberCredential === undefined) {
      throw new Error(MEMBER_CREDENTIAL_MISSING_MESSAGE);
    }
    const { provider } = memberCredential;
    const holder = holders.get(conversationId);
    if (holder !== undefined && holder !== provider) {
      await runners.get(holder)?.disposeSession(conversationId);
    }
    deps.onCredential(conversationId, memberCredential);
    const runner = runnerFor(provider);
    holders.set(conversationId, provider);
    yield* runner.start(message, ctx);
  }

  return {
    start,
    interruptSession: (conversationId) =>
      each((runner) => runner.interruptSession(conversationId)),
    disposeSession: async (conversationId) => {
      holders.delete(conversationId);
      await Promise.all(
        [...runners.values()].map((runner) =>
          runner.disposeSession(conversationId),
        ),
      );
    },
    applySettings: (next: AppSettings) => {
      settings = next;
      each((runner) => runner.applySettings(next));
    },
    refreshSession: (conversationId) =>
      each((runner) => runner.refreshSession(conversationId)),
    dispose: async (reason?: RunnerError) => {
      isClosed = true;
      holders.clear();
      for (const name of NATIVE_PROVIDER_NAMES) {
        const runner = runners.get(name);
        if (runner !== undefined) disposals.track(runner.dispose(reason));
      }
      runners.clear();
      await disposals.settle();
    },
  };
}
