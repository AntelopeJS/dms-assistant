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
  getConfig(): DmsAiConfig;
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

const PortMembers = z.object({
  getConfig: z.function(),
  getMemberCredential: z.function(),
  getMemberState: z.function(),
  myAgentsPath: z.string(),
});

const PortSchema = z.custom<DmsAiPort>(
  (value) => PortMembers.safeParse(value).success,
);

async function importDmsAi(): Promise<DmsAiPort | undefined> {
  try {
    const loaded: unknown = await import(DMS_AI_SPECIFIER);
    const port = PortSchema.safeParse(loaded);
    return port.success ? port.data : undefined;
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
  return (await loadDmsAi())?.getConfig() ?? ASSISTANT_OFF;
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

/** Where a member links their agent subscription; empty when the DMS has no such page. */
export async function readMyAgentsPath(): Promise<string> {
  return (await loadDmsAi())?.myAgentsPath ?? "";
}
