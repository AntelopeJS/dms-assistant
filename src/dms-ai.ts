import { z } from "zod";
import type { Subscription } from "./constants/production";

/** What the assistant may read of the DMS: nothing, the structure of its data, or the data. */
export type DmsAiRead = false | "structure" | "data";

/** The credential a member linked in the DMS, as the sidecar receives it. */
export type MemberAiCredential =
  | {
      provider: "claude";
      kind: "oauth-token" | "api-key";
      secret: string;
    }
  | {
      provider: "codex";
      accessToken: string;
      /** Epoch milliseconds. */
      expiresAt: number;
      accountId?: string;
    };

/** The AI settings of the DMS project. */
export interface DmsAiConfig {
  analyst: DmsAiRead;
  actions: boolean;
  subscription: Subscription;
}

/** What the DMS lets one member do with the assistant. */
export interface MemberAiState {
  read: DmsAiRead;
  act: boolean;
  subscription: Subscription;
  linked?: "claude" | "codex";
}

/** What `@antelopejs/interface-dms/ai` offers this module. */
export interface DmsAiPort {
  getConfig(): Promise<DmsAiConfig>;
  getMemberCredential(
    userId: string,
    tenantId: string,
  ): Promise<MemberAiCredential | undefined>;
  getMemberState(userId: string, tenantId: string): Promise<MemberAiState>;
  readonly myAgentsPath: string;
}

/**
 * Where the DMS's AI subpath is imported from: the one place to swap for a
 * static import once the subpath ships in the installed interface.
 */
const DMS_AI_SPECIFIER = "@antelopejs/interface-dms/ai";

/** What `@antelopejs/interface-dms/ai` exports, under its own names. */
interface DmsAiExports {
  GetAiConfig(): Promise<DmsAiConfig>;
  GetMemberAiCredential(
    userId: string,
    tenantId: string,
  ): Promise<MemberAiCredential | undefined>;
  GetMemberAiState(userId: string, tenantId: string): Promise<MemberAiState>;
  MY_AI_AGENTS_PATH: string;
}

const ExportMembers = z.object({
  GetAiConfig: z.function(),
  GetMemberAiCredential: z.function(),
  GetMemberAiState: z.function(),
  MY_AI_AGENTS_PATH: z.string(),
});

const ExportsSchema = z.custom<DmsAiExports>(
  (value) => ExportMembers.safeParse(value).success,
);

/**
 * Where a member links their agent subscription, as the DMS names it: the
 * answer while the installed DMS has no AI subpath, which only development
 * reaches.
 */
const MY_AI_AGENTS_FALLBACK_PATH = "/settings/user/ai-agents";

async function importDmsAi(): Promise<DmsAiPort | undefined> {
  try {
    const loaded: unknown = await import(DMS_AI_SPECIFIER);
    const exported = ExportsSchema.safeParse(loaded);
    if (!exported.success) return undefined;
    const dms = exported.data;
    return {
      getConfig: () => dms.GetAiConfig(),
      getMemberCredential: (userId, tenantId) =>
        dms.GetMemberAiCredential(userId, tenantId),
      getMemberState: (userId, tenantId) =>
        dms.GetMemberAiState(userId, tenantId),
      myAgentsPath: dms.MY_AI_AGENTS_PATH,
    };
  } catch {
    return undefined;
  }
}

let injected: DmsAiPort | undefined;
let loading: Promise<DmsAiPort | undefined> | undefined;

/** Replaces the DMS port with `port`, or restores the import with `undefined`; for tests. */
export function setDmsAiPort(port: DmsAiPort | undefined): void {
  injected = port;
  loading = undefined;
}

/** The DMS port, or `undefined` while the installed DMS has no AI subpath. */
export function loadDmsAi(): Promise<DmsAiPort | undefined> {
  if (injected !== undefined) return Promise.resolve(injected);
  loading ??= importDmsAi();
  return loading;
}

/** What a DMS without the AI subpath says: the assistant is off. */
const ASSISTANT_OFF: DmsAiConfig = {
  analyst: false,
  actions: false,
  subscription: "member",
};

/** The DMS's AI settings; the assistant off when the DMS has none. */
export async function readDmsAiConfig(): Promise<DmsAiConfig> {
  return (await (await loadDmsAi())?.getConfig()) ?? ASSISTANT_OFF;
}

/** The member's linked credential, `undefined` when there is none or the DMS has no AI subpath. */
export async function readMemberCredential(
  userId: string,
  tenantId: string,
): Promise<MemberAiCredential | undefined> {
  return (await loadDmsAi())?.getMemberCredential(userId, tenantId);
}

/** What the DMS lets the member do, `undefined` when the DMS has no AI subpath. */
export async function readMemberState(
  userId: string,
  tenantId: string,
): Promise<MemberAiState | undefined> {
  return (await loadDmsAi())?.getMemberState(userId, tenantId);
}

/** Where a member links their agent subscription. */
export async function readMyAgentsPath(): Promise<string> {
  return (await loadDmsAi())?.myAgentsPath ?? MY_AI_AGENTS_FALLBACK_PATH;
}
