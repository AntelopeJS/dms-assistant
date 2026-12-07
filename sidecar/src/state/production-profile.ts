import { z } from "zod";
import { DEFAULT_SETTINGS } from "../constants/settings.js";
import {
  type AppSettings,
  REQUEST_TIMEOUT_MINUTES,
  THINKING_LEVELS,
} from "./settings-types.js";
import {
  DEFAULT_PROVIDER_NAME,
  PROVIDER_NAMES,
  type ProviderName,
} from "./types.js";

export const PRODUCTION_SUBSCRIPTIONS = ["member", "server"] as const;
export type ProductionSubscription = (typeof PRODUCTION_SUBSCRIPTIONS)[number];

/**
 * What the backend derives from `antelope.config` in production and passes
 * as `--production-profile`. Absent in development, where the settings
 * file is the only source.
 */
export interface ProductionProfile {
  /**
   * Whose credential runs the agent: `member` the signed-in member's own,
   * which the backend hands over per turn, `server` the machine's.
   */
  subscription: ProductionSubscription;
  /** The configured agent; read only with the `server` subscription. */
  provider: ProviderName;
  /** The model of Claude and Codex; the ACP agents ignore it. */
  model: string;
  thinking: AppSettings["thinking"];
  requestTimeoutMinutes: AppSettings["requestTimeoutMinutes"];
  notifyRequests: boolean;
}

const PROFILE_LOG_PREFIX = "[dms-assistant sidecar profile]";

/** The settings a profile locks, with the profile's own rendering of them. */
type LockableSettingsKey =
  | "provider"
  | "claudeModel"
  | "codexModel"
  | "thinking"
  | "requestTimeoutMinutes"
  | "notifyRequests";

/**
 * One lenient field: anything the schema does not accept, or a missing value,
 * keeps its default.
 */
function lenient<T extends z.ZodType>(schema: T, fallback: z.output<T>) {
  return z.unknown().pipe(schema).catch(fallback);
}

const ProfileSchema = z.object({
  subscription: lenient(z.enum(PRODUCTION_SUBSCRIPTIONS), "member"),
  provider: z
    .unknown()
    .pipe(z.enum(PROVIDER_NAMES))
    .catch((ctx) => {
      if (ctx.input !== undefined) {
        console.warn(
          `${PROFILE_LOG_PREFIX} unknown provider ${JSON.stringify(ctx.input)}: using ${DEFAULT_PROVIDER_NAME}`,
        );
      }
      return DEFAULT_PROVIDER_NAME;
    }),
  model: lenient(z.string().trim().min(1), DEFAULT_SETTINGS.claudeModel),
  thinking: lenient(z.enum(THINKING_LEVELS), DEFAULT_SETTINGS.thinking),
  requestTimeoutMinutes: lenient(
    z.literal(REQUEST_TIMEOUT_MINUTES),
    DEFAULT_SETTINGS.requestTimeoutMinutes,
  ),
  notifyRequests: lenient(z.boolean(), DEFAULT_SETTINGS.notifyRequests),
});

/**
 * Reads the `--production-profile` value. Never throws: a field it does not
 * accept keeps its default, an unknown provider falls back to Claude with a
 * warning, and a value that is no JSON object is the all-default profile, in
 * which the member's own credential runs the agent, so a broken flag never
 * hands out the machine's.
 */
export function parseProductionProfile(value: string): ProductionProfile {
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    console.warn(`${PROFILE_LOG_PREFIX} not JSON: using the defaults`);
  }
  const parsed = ProfileSchema.safeParse(raw);
  return parsed.success ? parsed.data : ProfileSchema.parse({});
}

/** The settings keys a profile fixes: the provider only on the server subscription. */
export function lockedSettingsKeys(
  profile: ProductionProfile,
): readonly LockableSettingsKey[] {
  const keys: LockableSettingsKey[] = [
    "claudeModel",
    "codexModel",
    "thinking",
    "requestTimeoutMinutes",
    "notifyRequests",
  ];
  return profile.subscription === "server" ? ["provider", ...keys] : keys;
}

/** The stored settings with the profile's values over the keys it locks. */
export function overlaySettings(
  stored: AppSettings,
  profile: ProductionProfile,
): AppSettings {
  const overlay: Pick<AppSettings, LockableSettingsKey> = {
    provider:
      profile.subscription === "server" ? profile.provider : stored.provider,
    claudeModel: profile.model,
    codexModel: profile.model,
    thinking: profile.thinking,
    requestTimeoutMinutes: profile.requestTimeoutMinutes,
    notifyRequests: profile.notifyRequests,
  };
  return { ...stored, ...overlay };
}
