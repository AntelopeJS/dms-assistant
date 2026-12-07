import {
  type AiConfig,
  type AiReadMode,
  GetAiConfig,
  GetMemberAiCredential,
  GetMemberAiState,
  type MemberAiCredential,
  type MemberAiState,
  MY_AI_AGENTS_PATH,
} from "@antelopejs/interface-dms/ai";

/** What the assistant may read of the DMS: nothing, the structure of its data, or the data. */
export type DmsAiRead = AiReadMode;

export type { MemberAiCredential, MemberAiState };

/** The AI settings of the DMS project. */
export type DmsAiConfig = AiConfig;

/** What this module asks of `@antelopejs/interface-dms/ai`; tests replace it. */
export interface DmsAiPort {
  getConfig(): Promise<DmsAiConfig>;
  getMemberCredential(
    userId: string,
    tenantId: string,
  ): Promise<MemberAiCredential | undefined>;
  getMemberState(userId: string, tenantId: string): Promise<MemberAiState>;
  readonly myAgentsPath: string;
}

const DMS_PORT: DmsAiPort = {
  getConfig: () => GetAiConfig(),
  getMemberCredential: (userId, tenantId) =>
    GetMemberAiCredential(userId, tenantId),
  getMemberState: (userId, tenantId) => GetMemberAiState(userId, tenantId),
  myAgentsPath: MY_AI_AGENTS_PATH,
};

let port: DmsAiPort = DMS_PORT;

/** Replaces the DMS port with `replacement`, or restores the DMS's own with `undefined`; for tests. */
export function setDmsAiPort(replacement: DmsAiPort | undefined): void {
  port = replacement ?? DMS_PORT;
}

/** The DMS's AI settings. */
export function readDmsAiConfig(): Promise<DmsAiConfig> {
  return port.getConfig();
}

/** The member's linked credential, `undefined` when there is none. */
export function readMemberCredential(
  userId: string,
  tenantId: string,
): Promise<MemberAiCredential | undefined> {
  return port.getMemberCredential(userId, tenantId);
}

/** What the DMS lets the member do. */
export function readMemberState(
  userId: string,
  tenantId: string,
): Promise<MemberAiState> {
  return port.getMemberState(userId, tenantId);
}

/** Where a member links their agent subscription. */
export function readMyAgentsPath(): string {
  return port.myAgentsPath;
}
