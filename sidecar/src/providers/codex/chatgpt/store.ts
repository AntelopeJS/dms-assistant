import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { CHATGPT_AUTH_FILE_NAME } from "../../../constants/chatgpt.js";
import { machineConfigDir } from "../../../state/machine-config-dir.js";
import { writePrivateFile } from "../../../state/private-file.js";

/** The tokens of a signed-in account; cleared on sign-out. */
export interface ChatGptTokens {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  /** Epoch ms after which the access token is refused. */
  expiresAt: number;
  scopes: string[];
}

/**
 * What the machine remembers. The host id and the issued client id outlive a
 * sign-out: signing in again on the same host reuses both, as OpenAI requires.
 */
export interface ChatGptAuthRecord {
  /** Opaque and stable per machine; identifies the host, never the user. */
  hostId: string;
  clientId?: string;
  subject?: string;
  email?: string;
  tokens?: ChatGptTokens;
  savedAt?: string;
}

export function chatGptAuthFile(): string {
  return path.join(machineConfigDir(), CHATGPT_AUTH_FILE_NAME);
}

const tokensSchema = z.looseObject({
  accessToken: z.string(),
  refreshToken: z.string(),
  idToken: z.string(),
  expiresAt: z.number(),
  scopes: z.array(z.string()),
});

const authRecordSchema = z.looseObject({
  hostId: z.string().min(1),
  clientId: z.string().optional().catch(undefined),
  subject: z.string().optional().catch(undefined),
  email: z.string().optional().catch(undefined),
  savedAt: z.string().optional().catch(undefined),
  tokens: z.unknown().optional(),
});

/**
 * The stored record, or undefined when there is none or it is unreadable.
 * Synchronous: the availability check that calls it is.
 */
export function readAuthRecord(): ChatGptAuthRecord | undefined {
  try {
    const record = authRecordSchema.safeParse(
      JSON.parse(readFileSync(chatGptAuthFile(), "utf8")),
    );
    if (!record.success) return undefined;
    return {
      ...record.data,
      tokens: tokensSchema.safeParse(record.data.tokens).data,
    };
  } catch {
    return undefined;
  }
}

/** The stored record, or a fresh one carrying a new host id. */
export function readOrCreateAuthRecord(): ChatGptAuthRecord {
  return readAuthRecord() ?? { hostId: `urn:uuid:${randomUUID()}` };
}

/**
 * Readable by the current account only, and never seen half written by a
 * reader in another sidecar: see {@link writePrivateFile}.
 */
export async function writeAuthRecord(
  record: ChatGptAuthRecord,
): Promise<void> {
  const saved: ChatGptAuthRecord = {
    ...record,
    savedAt: new Date().toISOString(),
  };
  await writePrivateFile(chatGptAuthFile(), JSON.stringify(saved, null, 2));
}

/** Whether the record holds tokens that may still work, plan scope included. */
export function isSignedIn(record: ChatGptAuthRecord | undefined): boolean {
  return record?.tokens !== undefined && record.clientId !== undefined;
}
