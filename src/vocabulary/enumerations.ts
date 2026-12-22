import type { Vocabulary, VocabularyEntry } from "./types";

/** How a tool call was allowed, or who ran a saved prompt (sidecar `AllowedBy`). */
export const ALLOWED_BY: Vocabulary = {
  read_auto: { icon: "i-ph-eye", tone: "neutral" },
  builder_auto: { icon: "i-ph-hammer", tone: "secondary" },
  approved: { icon: "i-ph-check-circle", tone: "success" },
  rule: { icon: "i-ph-key", tone: "info" },
  auto_approved: { icon: "i-ph-seal-check", tone: "success" },
  auto_denied: { icon: "i-ph-prohibit", tone: "warning" },
  blocked: { icon: "i-ph-shield-warning", tone: "warning" },
  denied: { icon: "i-ph-prohibit", tone: "error" },
  expired: { icon: "i-ph-timer", tone: "neutral" },
  scheduled: { icon: "i-ph-clock-clockwise", tone: "info" },
  member: { icon: "i-ph-user", tone: "neutral" },
};

/** What came out of a tool call (activity `result`). */
export const ACTIVITY_RESULTS: Vocabulary = {
  done: { icon: "i-ph-check", tone: "success" },
  pending: { icon: "i-ph-hand-palm", tone: "warning" },
  failed: { icon: "i-ph-warning-circle", tone: "error" },
  denied: { icon: "i-ph-prohibit", tone: "error" },
  blocked: { icon: "i-ph-shield-warning", tone: "warning" },
  stopped: { icon: "i-ph-stop-circle", tone: "neutral" },
  expired: { icon: "i-ph-timer", tone: "neutral" },
  held: { icon: "i-ph-pause-circle", tone: "warning" },
};

/** The audit log's tabs (activity `category`). */
export const ACTIVITY_CATEGORIES: Vocabulary = {
  changed: { icon: "i-ph-git-diff", tone: "secondary" },
  asked: { icon: "i-ph-hand-palm", tone: "warning" },
  denied: { icon: "i-ph-prohibit", tone: "error" },
  failed: { icon: "i-ph-warning-circle", tone: "error" },
  held: { icon: "i-ph-pause-circle", tone: "warning" },
  prompt_runs: { icon: "i-ph-bookmark-simple", tone: "primary" },
};

/** The coding agents this module draws by name. */
export const AGENTS: Vocabulary = {
  claude: { icon: "i-ph-robot", tone: "neutral" },
  codex: { icon: "i-ph-robot", tone: "neutral" },
};

/** How any other coding agent is drawn: the sidecar lists them, so the module cannot. */
const FALLBACK_AGENT: VocabularyEntry = {
  icon: "i-ph-robot",
  tone: "neutral",
};

/** How an agent is drawn: its own entry, else the fallback every ACP agent shares. */
export function agentEntry(name: string): VocabularyEntry {
  return Object.hasOwn(AGENTS, name) ? AGENTS[name] : FALLBACK_AGENT;
}
