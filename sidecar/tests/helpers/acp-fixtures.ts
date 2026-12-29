import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { type JsonValue, JsonValueSchema } from "../../src/protocol/json.js";
import type { AcpAgentName } from "../../src/constants/acp-agents.js";
import {
  MOCK_ACP_FLAG_ENABLED,
  MOCK_ACP_FLAG_ENV,
  MOCK_ACP_LIST_SEPARATOR,
  MOCK_ACP_MISSING_ENV,
  MOCK_ACP_SIGNED_OUT_ENV,
  MOCK_ACP_TRACE_ENV,
} from "../../src/constants/acp.js";
import { forgetAcpSignIns } from "../../src/providers/acp/sign-in.js";
import {
  parseSessionUpdate,
  type SessionUpdate,
} from "../../src/providers/acp/schemas.js";

/** What every agent's stub writes: the file the turn is about. */
export const ACP_NOTE_PATH = "notes/acp-note.md";
export const ACP_NOTE_CONTENT = "Written over ACP.";

/** The project root the recordings are read with, where they carry the placeholder. */
export const RECORDED_ROOT = "/srv/project";

const TRANSCRIPTS = resolve(
  import.meta.dirname,
  "../fixtures/mock-acp/transcripts",
);
const CWD_PLACEHOLDER = "{{cwd}}";

/** Points every agent at the stub that replays its transcript. */
export function useMockAcp(): void {
  process.env[MOCK_ACP_FLAG_ENV] = MOCK_ACP_FLAG_ENABLED;
}

/** Puts every knob of the stub back, and forgets what the sidecar recorded of each sign-in. */
export function resetMockAcp(): void {
  delete process.env[MOCK_ACP_FLAG_ENV];
  delete process.env[MOCK_ACP_SIGNED_OUT_ENV];
  delete process.env[MOCK_ACP_MISSING_ENV];
  delete process.env[MOCK_ACP_TRACE_ENV];
  delete process.env[STOP_REASON_ENV];
  delete process.env[COMPACT_ENV];
  delete process.env[LOAD_REFUSED_ENV];
  delete process.env[LATE_UPDATE_ENV];
  forgetAcpSignIns();
}

/** Makes those agents answer `session/new` with the sign-in error. Read when an agent is started. */
export function acpSignedOut(...agents: AcpAgentName[]): void {
  process.env[MOCK_ACP_SIGNED_OUT_ENV] = agents.join(MOCK_ACP_LIST_SEPARATOR);
}

/** Makes those agents count as not installed. */
export function acpMissing(...agents: AcpAgentName[]): void {
  process.env[MOCK_ACP_MISSING_ENV] = agents.join(MOCK_ACP_LIST_SEPARATOR);
}

const STOP_REASON_ENV = "MOCK_ACP_STOP_REASON";
const COMPACT_ENV = "MOCK_ACP_COMPACT";
const LOAD_REFUSED_ENV = "MOCK_ACP_LOAD_REFUSED";
const LATE_UPDATE_ENV = "MOCK_ACP_LATE_UPDATE";

/** The id of the request the stub sends after a late update, which the sidecar answers once it has handled it. */
export const ACP_LATE_PING_ID = "agent-late-ping";

/** Makes the stub send an agent message with this text shortly after each turn's answer, followed by a request of its own. */
export function acpSendsLateUpdate(text: string): void {
  process.env[LATE_UPDATE_ENV] = text;
}

/** Makes the stub end every turn with that stop reason in place of the recorded one. */
export function acpStopsWith(stopReason: string): void {
  process.env[STOP_REASON_ENV] = stopReason;
}

/** Makes the stub answer `session/load` that it has no sign-in, and `session/new` as usual. */
export function acpRefusesLoad(): void {
  process.env[LOAD_REFUSED_ENV] = MOCK_ACP_FLAG_ENABLED;
}

/** Makes the stub report the conversation compacted at the end of every turn. */
export function acpCompacts(): void {
  process.env[COMPACT_ENV] = MOCK_ACP_FLAG_ENABLED;
}

/** Makes the stub append every frame it receives and sends to the file. */
export function traceAcpInto(file: string): void {
  process.env[MOCK_ACP_TRACE_ENV] = file;
}

const TracedFrame = z.object({
  dir: z.enum(["in", "out"]),
  frame: z.looseObject({
    id: z.union([z.number(), z.string()]).optional(),
    method: z.string().optional(),
    params: z.looseObject({}).optional(),
  }),
});

export type TracedAcpFrame = z.infer<typeof TracedFrame>;

/** The frames the stub saw and sent, in order. */
export function readAcpTrace(file: string): TracedAcpFrame[] {
  try {
    return readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => TracedFrame.parse(JSON.parse(line)));
  } catch {
    return [];
  }
}

/** The frames the sidecar sent the agent, by method. */
export function sentTo(trace: readonly TracedAcpFrame[], method: string) {
  return trace.filter(
    (entry) => entry.dir === "in" && entry.frame.method === method,
  );
}

const TranscriptSchema = z.looseObject({
  initialize: JsonValueSchema,
  turns: z.array(
    z.looseObject({
      match: z.string(),
      steps: z.array(z.unknown()),
      result: JsonValueSchema,
    }),
  ),
});

function readTranscriptText(agent: AcpAgentName): string {
  return readFileSync(resolve(TRANSCRIPTS, `${agent}.json`), "utf8");
}

/** One recorded turn of an agent: the updates it sends, in order, with the project root filled in. */
export interface RecordedTurn {
  match: string;
  updates: SessionUpdate[];
  /** The raw `update` bodies, for a test that feeds the adapter by hand. */
  rawUpdates: JsonValue[];
  result: JsonValue;
}

const UpdateStep = z.object({ update: JsonValueSchema });

export function recordedTurns(agent: AcpAgentName): RecordedTurn[] {
  const text = readTranscriptText(agent).replaceAll(
    CWD_PLACEHOLDER,
    RECORDED_ROOT,
  );
  const transcript = TranscriptSchema.parse(JSON.parse(text));
  return transcript.turns.map((turn) => {
    const rawUpdates = turn.steps.flatMap((step) => {
      const parsed = UpdateStep.safeParse(step);
      return parsed.success ? [parsed.data.update] : [];
    });
    return {
      match: turn.match,
      rawUpdates,
      updates: rawUpdates.flatMap((update) => {
        const parsed = parseSessionUpdate({ sessionId: "recorded", update });
        return parsed === undefined ? [] : [parsed.update];
      }),
      result: turn.result,
    };
  });
}

const PermissionStep = z.object({ permission: z.looseObject({}) });

/**
 * Whether the agent's recorded turn waits on a `session/request_permission`
 * before it writes: what the recording says, not what a test assumes of the
 * agent.
 */
export function waitsForPermission(agent: AcpAgentName): boolean {
  const transcript = TranscriptSchema.parse(
    JSON.parse(readTranscriptText(agent)),
  );
  const writesNote = transcript.turns.at(-1);
  return (writesNote?.steps ?? []).some(
    (step) => PermissionStep.safeParse(step).success,
  );
}
