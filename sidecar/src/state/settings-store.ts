import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import {
  DEFAULT_SETTINGS,
  SETTINGS_LOG_PREFIX,
} from "../constants/settings.js";
import { STATE_FILE_ENCODING, STATE_JSON_INDENT } from "../constants/state.js";
import {
  ACP_CHAT_MODES,
  type AppSettings,
  CHAT_MODES,
  CHECKPOINT_RETENTION_DAYS,
  GENERATION_MODES,
  REQUEST_TIMEOUT_MINUTES,
  THINKING_LEVELS,
} from "./settings-types.js";
import {
  lockedSettingsKeys,
  overlaySettings,
  type ProductionProfile,
} from "./production-profile.js";
import { PROVIDER_NAMES } from "./types.js";

export interface CreateSettingsStoreOptions {
  filePath: string;
  /** Absent in development: the stored settings are the settings. */
  profile?: ProductionProfile;
}

export interface SettingsStore {
  /** The settings in force: the stored ones, with the profile's over the keys it locks. */
  get(): AppSettings;
  /**
   * Takes new settings. A key the profile locks keeps its stored value on
   * disk: the profile's value is never written to the settings file.
   */
  set(next: AppSettings): void;
  /** The keys the production profile fixes, none in development. */
  lockedKeys(): readonly (keyof AppSettings)[];
  load(): Promise<void>;
  flush(): Promise<void>;
}

interface SettingsState {
  filePath: string;
  profile: ProductionProfile | undefined;
  /** What the file holds, never the profile's overlay. */
  current: AppSettings;
  inflight: Promise<void> | null;
}

/**
 * One lenient schema per stored field: anything else in the file (an unknown
 * key, a value it does not accept) is ignored and the field keeps its current
 * value (the default when parsing a stored file).
 */
function lenient<T extends z.ZodType>(schema: T) {
  return z.unknown().pipe(schema).optional().catch(undefined);
}

const FlatSettingsSchema = z.object({
  provider: lenient(z.enum(PROVIDER_NAMES)),
  thinking: lenient(z.enum(THINKING_LEVELS)),
  claudeModel: lenient(z.string().trim().min(1)),
  codexModel: lenient(z.string().trim().min(1).nullable()),
  codexEffort: lenient(z.string().trim().min(1).nullable()),
  generationMode: lenient(z.enum(GENERATION_MODES)),
  allowLocalSkills: lenient(z.boolean()),
  alwaysAskDependencies: lenient(z.boolean()),
  alwaysAskBlockRemoval: lenient(z.boolean()),
  requestTimeoutMinutes: lenient(z.literal(REQUEST_TIMEOUT_MINUTES)),
  notifyRequests: lenient(z.boolean()),
  checkpointRetentionDays: lenient(z.literal(CHECKPOINT_RETENTION_DAYS)),
});

const StoredSettingsSchema = FlatSettingsSchema.extend({
  defaultModes: lenient(
    z.object({
      claude: lenient(z.enum(CHAT_MODES)),
      codex: lenient(z.enum(CHAT_MODES)),
      acp: lenient(z.enum(ACP_CHAT_MODES)),
    }),
  ),
});

type SettingsPatchInput = z.input<typeof StoredSettingsSchema>;

const FLAT_SETTINGS_KEYS = FlatSettingsSchema.keyof().options;

/**
 * Merges a partial update over `current`, keeping a field, or one provider's
 * default mode, from `current` whenever the update leaves it out or carries a
 * value it does not accept: Plan, for the ACP agents, is one.
 */
export function mergeSettings(
  current: AppSettings,
  patch: SettingsPatchInput,
): AppSettings {
  const accepted = StoredSettingsSchema.parse(patch);
  const merged: AppSettings = {
    ...current,
    defaultModes: {
      claude: accepted.defaultModes?.claude ?? current.defaultModes.claude,
      codex: accepted.defaultModes?.codex ?? current.defaultModes.codex,
      acp: accepted.defaultModes?.acp ?? current.defaultModes.acp,
    },
  };
  for (const key of FLAT_SETTINGS_KEYS) {
    const value = accepted[key];
    if (value !== undefined) Object.assign(merged, { [key]: value });
  }
  return merged;
}

export function parseSettings(raw: string): AppSettings {
  try {
    const stored: unknown = JSON.parse(raw);
    const parsed = StoredSettingsSchema.safeParse(stored);
    if (!parsed.success) return DEFAULT_SETTINGS;
    return mergeSettings(DEFAULT_SETTINGS, parsed.data);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

async function readSettings(filePath: string): Promise<AppSettings> {
  try {
    const raw = await readFile(filePath, STATE_FILE_ENCODING);
    return parseSettings(raw);
  } catch (err) {
    const isMissing =
      err instanceof Error && "code" in err && err.code === "ENOENT";
    if (isMissing) return DEFAULT_SETTINGS;
    console.warn(`${SETTINGS_LOG_PREFIX} read failed: ${String(err)}`);
    return DEFAULT_SETTINGS;
  }
}

async function persistSettings(
  filePath: string,
  settings: AppSettings,
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const json = JSON.stringify(settings, null, STATE_JSON_INDENT);
  await writeFile(filePath, json, STATE_FILE_ENCODING);
}

/**
 * Writes the current settings once the write before is done: two writes of the
 * same file at once leave a mix of both, which the next start cannot read.
 */
function writeSettings(state: SettingsState): void {
  const previous = state.inflight ?? Promise.resolve();
  state.inflight = previous
    .then(() => persistSettings(state.filePath, state.current))
    .catch((err: unknown) => {
      console.warn(`${SETTINGS_LOG_PREFIX} write failed: ${String(err)}`);
    });
}

export function createSettingsStore(
  options: CreateSettingsStoreOptions,
): SettingsStore {
  const state: SettingsState = {
    filePath: options.filePath,
    profile: options.profile,
    current: DEFAULT_SETTINGS,
    inflight: null,
  };
  const { profile } = state;
  const locked = profile === undefined ? [] : lockedSettingsKeys(profile);
  return {
    get: () =>
      profile === undefined
        ? state.current
        : overlaySettings(state.current, profile),
    lockedKeys: () => locked,
    set: (next) => {
      const stored = state.current;
      const kept: AppSettings = { ...next };
      for (const key of locked) Object.assign(kept, { [key]: stored[key] });
      state.current = kept;
      writeSettings(state);
    },
    load: async () => {
      state.current = await readSettings(state.filePath);
    },
    flush: async () => {
      if (state.inflight !== null) await state.inflight;
    },
  };
}
