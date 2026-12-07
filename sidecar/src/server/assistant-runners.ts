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
import {
  createSwitchingRunner,
  type ProviderRunnerFactory,
} from "../agent/switching-runner.js";
import { ANALYST_NATIVE_ONLY_REASON } from "../constants/analyst.js";
import type { AiMcpServerDeps } from "../mcp/types.js";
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
import type { AppSettings, TurnSettings } from "../state/settings-types.js";
import {
  PROVIDER_NAMES,
  type ProviderName,
  providerTier,
} from "../state/types.js";

/** What the runners are built from, of the sidecar's options. */
export interface AssistantRunnerOptions {
  hostProjectRoot: string;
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
  const analyst = createSwitchingRunner(
    buildRunnerFactories(options, runtime, ANALYST_PROFILE),
    settings,
    (name) =>
      providerTier(name) === "native"
        ? unavailableReason(name)
        : ANALYST_NATIVE_ONLY_REASON,
  );
  return createAssistantRunner({
    runners: { builder, analyst },
    modeOf: (conversationId) =>
      deps.conversationModes().state(conversationId).assistant,
  });
}
