import type {
  deleteSession as RealDeleteSession,
  getSessionInfo as RealGetSessionInfo,
  query as RealQuery,
} from "@anthropic-ai/claude-agent-sdk";
import {
  MOCK_CLAUDE_FLAG_ENABLED,
  MOCK_CLAUDE_FLAG_ENV,
  MOCK_CLAUDE_SDK_RELATIVE,
  REAL_SDK_PACKAGE,
} from "../../constants/claude.js";

export interface LoadedSdk {
  query: typeof RealQuery;
  getSessionInfo: typeof RealGetSessionInfo;
  deleteSession: typeof RealDeleteSession;
}

function isMockEnabled(): boolean {
  return process.env[MOCK_CLAUDE_FLAG_ENV] === MOCK_CLAUDE_FLAG_ENABLED;
}

export async function loadSdk(): Promise<LoadedSdk> {
  const specifier = isMockEnabled()
    ? MOCK_CLAUDE_SDK_RELATIVE
    : REAL_SDK_PACKAGE;
  const opaque: string = specifier;
  const mod: unknown = await import(opaque);
  // SAFETY: a computed import specifier is untyped, and both the agent SDK and the mock-claude fixture it can name export `query`, `getSessionInfo` and `deleteSession` with the SDK's signatures, the only members read here.
  const sdk = mod as LoadedSdk;
  return {
    query: sdk.query,
    getSessionInfo: sdk.getSessionInfo,
    deleteSession: sdk.deleteSession,
  };
}
