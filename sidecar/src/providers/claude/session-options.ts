import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { ProviderSessionContext } from "../../agent/provider.js";
import type { SkillSource } from "../../skills/types.js";
import type { AssistantMode } from "../../state/assistant-mode.js";
import type { LoadedSdk } from "./sdk-loader.js";
import type { LiveSettings } from "./session-stream.js";
import type { WriteGroups } from "./write-group.js";

/** The options a session hands the SDK's `query()`. */
export type SessionOptions = Options;

/** The SDK options one kind of session opens with. */
export type SessionOptionsBuilder = (
  config: ProviderConfig,
  ctx: ProviderSessionContext,
  live: LiveSettings,
  writeGroups: WriteGroups,
  abortController: AbortController,
) => Promise<SessionOptions>;

/** What every session of one Claude provider is built from. */
export interface ProviderConfig {
  sdk?: LoadedSdk;
  timeoutMs: number;
  moduleRoots: string[];
  skillDirs: SkillSource[];
  buildOptions: SessionOptionsBuilder;
  /** Where a member's session keeps its CLI state; the sidecar's state directory. */
  stateDir?: string;
  /** Analyst's query keeps the tool surface it started with; Builder's follows the settings. */
  profile: AssistantMode;
}
