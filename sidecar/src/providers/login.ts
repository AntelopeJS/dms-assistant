/** Where a working login comes from. `env` always wins and cannot be changed from the UI. */
export type LoginSource =
  | "env"
  | "saved"
  | "claude-cli"
  | "chatgpt"
  | "agent-cli";

/**
 * One provider's login as the sidecar sees it. `unchecked` is an ACP agent
 * nobody has started or checked since the sidecar started: its CLI keeps its
 * own sign-in, which the sidecar cannot read without running it.
 */
export type ProviderLogin =
  | { status: "unchecked" }
  | { status: "signed-out" }
  | { status: "signed-in"; source: LoginSource; email?: string; plan?: string }
  | { status: "expired"; source: LoginSource; email?: string };
