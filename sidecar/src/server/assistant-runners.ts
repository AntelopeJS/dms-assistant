import { createAssistantRunner } from "../agent/assistant-runner.js";
import type { ConversationModes } from "../agent/conversation-modes.js";
import { groundAnalystTurn } from "../agent/host-context.js";
import type { AgentProviderOptions } from "../agent/provider.js";
import {
  type AgentRunner,
  type ConversationSettingsResolver,
  createAgentRunner,
  type TurnGrounding,
} from "../agent/runner.js";
import { createMemberRunner } from "../agent/member-runner.js";
import {
  createSwitchingRunner,
  type ProviderRunnerFactory,
} from "../agent/switching-runner.js";
import { ANALYST_NATIVE_ONLY_REASON } from "../constants/analyst.js";
import type { AiMcpServerDeps } from "../mcp/types.js";
import { memberCodexTokens } from "../providers/codex/chatgpt/member-tokens.js";
import {
  providerModule,
  providerUnavailableReason,
} from "../providers/registry.js";
import type {
  ProviderHostRuntime,
  ProviderRuntime,
} from "../providers/types.js";
import type { SkillSource } from "../skills/types.js";
import type { AssistantMode } from "../state/assistant-mode.js";
import { keyedRecord } from "../state/keyed-record.js";
import type { ProductionProfile } from "../state/production-profile.js";
import type { AppSettings, TurnSettings } from "../state/settings-types.js";
import {
  NATIVE_PROVIDER_NAMES,
  type NativeProviderName,
  PROVIDER_NAMES,
  type ProviderName,
  providerTier,
} from "../state/types.js";

/** What the runners are built from, of the sidecar's options. */
export interface AssistantRunnerOptions {
  hostProjectRoot: string;
  /** In production, what the backend derived from its config; its `member` subscription runs Analyst on each member's own credential. */
  productionProfile?: ProductionProfile;
  moduleRoots?: string[];
  skillDirs?: SkillSource[];
  providerRuntime: ProviderHostRuntime;
}

/** What the runners read of the live sidecar. */
export interface AssistantRunnerDeps {
  createMcpDeps: (conversationId: string) => AiMcpServerDeps;
  /** The conversations' modes, read once the services exist. */
  conversationModes: () => ConversationModes;
}

function buildBaseOptions(
  options: AssistantRunnerOptions,
  settings: AppSettings,
  profile: AssistantMode,
): AgentProviderOptions {
  return {
    settings,
    moduleRoots: options.moduleRoots ?? [],
    skillDirs: options.skillDirs ?? [],
    profile,
  };
}

/** How one assistant's runners treat a turn, whichever provider runs it. */
interface RunnerProfile {
  mode: AssistantMode;
  resolveSettings: ConversationSettingsResolver;
  ground?: TurnGrounding;
}

/**
 * One factory per registered provider, all built the same way: the registry is
 * the only thing here that knows which backends exist.
 */
function buildRunnerFactories(
  options: AssistantRunnerOptions,
  runtime: ProviderRuntime,
  profile: RunnerProfile,
): Record<ProviderName, ProviderRunnerFactory> {
  const factoryFor =
    (name: ProviderName): ProviderRunnerFactory =>
    (settings: AppSettings) =>
      createAgentRunner(
        providerModule(name).create(
          buildBaseOptions(options, settings, profile.mode),
          runtime,
        ),
        {
          settings,
          resolveSettings: profile.resolveSettings,
          ground: profile.ground,
        },
      );
  return keyedRecord(PROVIDER_NAMES, factoryFor);
}

function analystSettings(
  _conversationId: string,
  settings: AppSettings,
): TurnSettings {
  return { ...settings, mode: "normal" };
}

/**
 * Analyst's profile: its own session setup on either provider, and a host
 * context of the page alone (path and title) while the page chip is kept.
 */
const ANALYST_PROFILE: RunnerProfile = {
  mode: "analyst",
  resolveSettings: analystSettings,
  ground: groundAnalystTurn,
};

function pickNative(
  factories: Record<ProviderName, ProviderRunnerFactory>,
): Record<NativeProviderName, ProviderRunnerFactory> {
  return keyedRecord(NATIVE_PROVIDER_NAMES, (name) => factories[name]);
}

/**
 * The runner of every conversation: Builder's and Analyst's, each switching
 * with the provider setting. Analyst runs on a first-tier provider only, and
 * fails a turn on any other with the reason.
 */
export function buildAssistantRunner(
  options: AssistantRunnerOptions,
  settings: AppSettings,
  deps: AssistantRunnerDeps,
): AgentRunner {
  const runtime = {
    ...options.providerRuntime,
    createMcpDeps: deps.createMcpDeps,
  };
  const unavailableReason = (name: ProviderName): string | undefined =>
    providerUnavailableReason(name, {
      hostProjectRoot: options.hostProjectRoot,
    });
  const builder = createSwitchingRunner(
    buildRunnerFactories(options, runtime, {
      mode: "builder",
      resolveSettings: (conversationId, global) =>
        deps.conversationModes().settingsFor(conversationId, global),
    }),
    settings,
    unavailableReason,
  );
  const analystFactories = buildRunnerFactories(
    options,
    runtime,
    ANALYST_PROFILE,
  );
  const isMemberSubscription =
    options.productionProfile?.subscription === "member";
  const analystReason = (name: ProviderName): string | undefined =>
    providerTier(name) === "native"
      ? providerUnavailableReason(name, {
          hostProjectRoot: options.hostProjectRoot,
          isMemberSubscription,
        })
      : ANALYST_NATIVE_ONLY_REASON;
  const analyst = isMemberSubscription
    ? createMemberRunner({
        factories: pickNative(analystFactories),
        settings,
        unavailableReason: analystReason,
        onCredential: (conversationId, credential) => {
          if (credential.provider === "codex") {
            memberCodexTokens.set(conversationId, credential);
          }
        },
      })
    : createSwitchingRunner(analystFactories, settings, analystReason);
  return createAssistantRunner({
    runners: { builder, analyst },
    modeOf: (conversationId) =>
      deps.conversationModes().state(conversationId).assistant,
  });
}
