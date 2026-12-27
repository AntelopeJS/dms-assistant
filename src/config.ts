import { z } from "zod";
import type { DmsBuilderConfig } from "./builder/config";
import {
  DEFAULT_DENY_AFTER_MINUTES,
  DEFAULT_MODEL,
  DEFAULT_NOTIFY_REQUESTS,
  DEFAULT_PROVIDER,
  DEFAULT_THINKING,
  DENY_AFTER_MINUTES,
  type DenyAfterMinutes,
  THINKING_LEVELS,
  type ThinkingLevel,
} from "./constants/production";

/** What the assistant does with a request nobody answered, in production. */
interface UnansweredRequestsConfig {
  /** Minutes before an unanswered request is denied. */
  denyAfterMinutes?: DenyAfterMinutes;
  /** Whether the approver is notified of a request waiting for them. */
  notify?: boolean;
}

/**
 * Module configuration, as declared under the module's `config` in
 * `antelope.config.ts`. `provider`, `model`, `thinking` and
 * `unansweredRequests` apply in production only; in development the agent is
 * chosen in the Settings page.
 */
export interface AIConfig {
  /** Origin the sidecar reaches the DMS backend on, flags and all. */
  backendUrl?: string;
  /** The routes that connect a database. */
  builder?: DmsBuilderConfig;
  /**
   * The agent a production assistant runs on under a server subscription,
   * `claude` or `codex`. Any other name stops the module at start.
   */
  provider?: string;
  /** The model Claude and Codex run on in production. */
  model?: string;
  /** Claude Code's reasoning effort in production. Codex keeps its own. */
  thinking?: ThinkingLevel;
  /** What happens in production to a request nobody answers. */
  unansweredRequests?: UnansweredRequestsConfig;
}

/** The configuration the module runs on: every production key holds its value or its default. */
export interface ResolvedAIConfig extends AIConfig {
  provider: string;
  model: string;
  thinking: ThinkingLevel;
  unansweredRequests: Required<UnansweredRequestsConfig>;
}

const OriginSchema = z.string().trim().min(1);

/** The builder keys this module understands; a value of the wrong type leaves that key on its default. */
const BuilderConfigSchema = z.object({
  api: z
    .object({ enabled: z.boolean().optional().catch(undefined) })
    .optional()
    .catch(undefined),
});

const ProviderSchema = z.string().trim().min(1).catch(DEFAULT_PROVIDER);
const ModelSchema = z.string().trim().min(1).catch(DEFAULT_MODEL);
const ThinkingSchema = z.enum(THINKING_LEVELS).catch(DEFAULT_THINKING);

const DenyAfterMinutesSchema = z
  .union(DENY_AFTER_MINUTES.map((minutes) => z.literal(minutes)))
  .catch(DEFAULT_DENY_AFTER_MINUTES);

/** Each key of an unanswered-requests object keeps its default when its value is wrong. */
const UnansweredRequestsSchema = z
  .object({
    denyAfterMinutes: DenyAfterMinutesSchema,
    notify: z.boolean().catch(DEFAULT_NOTIFY_REQUESTS),
  })
  .catch({
    denyAfterMinutes: DEFAULT_DENY_AFTER_MINUTES,
    notify: DEFAULT_NOTIFY_REQUESTS,
  });

/**
 * Keeps only the keys this module understands: `backendUrl` when it carries a
 * non-empty origin, `builder` when it is an object, and the production keys
 * (`provider`, `model`, `thinking`, `unansweredRequests`), each on its default
 * when its value is wrong. Anything else leaves the module on its defaults.
 */
const ConfigSchema = z
  .object({
    backendUrl: z.unknown().optional(),
    builder: z.unknown().optional(),
    provider: z.unknown().optional(),
    model: z.unknown().optional(),
    thinking: z.unknown().optional(),
    unansweredRequests: z.unknown().optional(),
  })
  .transform(
    ({
      backendUrl,
      builder,
      provider,
      model,
      thinking,
      unansweredRequests,
    }): ResolvedAIConfig => {
      const config: ResolvedAIConfig = {
        provider: ProviderSchema.parse(provider),
        model: ModelSchema.parse(model),
        thinking: ThinkingSchema.parse(thinking),
        unansweredRequests: UnansweredRequestsSchema.parse(unansweredRequests),
      };
      const origin = OriginSchema.safeParse(backendUrl);
      if (origin.success) config.backendUrl = origin.data;
      const builderConfig = BuilderConfigSchema.safeParse(builder);
      if (builderConfig.success) config.builder = builderConfig.data;
      return config;
    },
  );

/** The configuration of a module given `raw`, the defaults where it names no usable value. */
export function resolveConfig(raw: AIConfig | undefined): ResolvedAIConfig {
  return ConfigSchema.safeParse(raw).data ?? ConfigSchema.parse({});
}

let current: ResolvedAIConfig = resolveConfig(undefined);

export function setConfig(config: ResolvedAIConfig): void {
  current = config;
}

export function getConfig(): ResolvedAIConfig {
  return current;
}
