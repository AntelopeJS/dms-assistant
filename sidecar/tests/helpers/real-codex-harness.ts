import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import type { ProviderSession } from "../../src/agent/provider.js";
import type {
  QuestionAnswers,
  QuestionRequest,
} from "../../src/agent/question-bus.js";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import {
  createMcpHttpRegistry,
  type McpHttpRegistry,
} from "../../src/mcp/http-binding.js";
import { createCodexProvider } from "../../src/providers/codex/provider.js";
import type { ChatMode, TurnSettings } from "../../src/state/settings-types.js";
import {
  type CapturedModelRequest,
  type FakeModelTurn,
  type FakeResponses,
  startFakeResponses,
} from "./fake-responses.js";
import { createTestBus } from "./permission-bus.js";
import { buildInertMcpDeps } from "./provider-runner.js";
import { TURN_SETTINGS } from "./turn-settings.js";

const CONVERSATION = "conv-real-codex";

export const WRITTEN_FILE = "hello.txt";
export const WRITTEN_TEXT = "hi from the fake model";
export const CHOSEN_MODEL = "gpt-6.1-terra";
export const CHOSEN_EFFORT = "high";

function patchAdding(file: string): string {
  return `*** Begin Patch\n*** Add File: ${file}\n+${WRITTEN_TEXT}\n*** End Patch\n`;
}

/**
 * A fake model that writes `file` (relative to the project, or absolute) on
 * its first call and reports it done on its next.
 */
export function writes(
  file: string,
): (request: CapturedModelRequest) => FakeModelTurn {
  const patch = patchAdding(file);
  return (request) =>
    request.endsWithToolOutput
      ? { kind: "say", text: "done" }
      : { kind: "apply_patch", patch };
}

/** A fake model that writes the project's file on its first call and reports it done on its next. */
export const writesTheFile = writes(WRITTEN_FILE);

/** What a turn of the real app-server did, as the person and the project saw it. */
export interface RealCodexRun {
  /** Permission prompts the person was asked. */
  prompts: () => number;
  /** Whether the file existed each time the turn's checkpoint was taken. */
  fileAtCheckpoint: () => boolean[];
  /** What the file holds, when it exists. */
  writtenText: () => string | undefined;
  /** The question cards the person was shown, in order. */
  cards: () => QuestionRequest[];
  /** Every model call the real app-server made, in order. */
  modelRequests: () => CapturedModelRequest[];
  /** Runs one turn in the chat mode, on the chosen model and effort. */
  runTurn: (mode: ChatMode) => Promise<void>;
  close: () => Promise<void>;
}

/**
 * A real Codex app-server, driven through the provider the way a chat drives
 * it, with the fake Responses endpoint in place of the ChatGPT plan's.
 */
export async function openRealCodexRun(
  script: (request: CapturedModelRequest) => FakeModelTurn,
  answerCard: (req: QuestionRequest) => QuestionAnswers = () => null,
): Promise<RealCodexRun> {
  const directory = await mkdtemp(join(tmpdir(), "dms-assistant-real-codex-"));
  const written = join(directory, WRITTEN_FILE);
  const fake: FakeResponses = await startFakeResponses(script);
  const checkpoints: boolean[] = [];
  const cards: QuestionRequest[] = [];
  let prompts = 0;
  const { bus } = createTestBus();
  vi.spyOn(bus, "requestPermission").mockImplementation(() => {
    prompts += 1;
    return Promise.resolve({ isAllowed: true, allowedBy: "approved" });
  });
  const registry: McpHttpRegistry = createMcpHttpRegistry();
  const provider = createCodexProvider({
    settings: TURN_SETTINGS,
    stateDir: join(directory, ".state"),
    mcpHttpRegistry: registry,
    createMcpDeps: buildInertMcpDeps,
    getMcpUrl: () => fake.mcpUrl,
    modelProviderBaseUrl: fake.baseUrl,
  });
  const session: ProviderSession = await provider.createSession({
    conversationId: CONVERSATION,
    hostProjectRoot: directory,
    getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
    settings: TURN_SETTINGS,
    permissionBus: bus,
    requestQuestion: (req) => {
      cards.push(req);
      return Promise.resolve(answerCard(req));
    },
    beforeMutation: () => {
      checkpoints.push(existsSync(written));
      return Promise.resolve();
    },
    onDisposed: () => {},
  });
  return {
    prompts: () => prompts,
    fileAtCheckpoint: () => checkpoints,
    writtenText: () =>
      existsSync(written) ? readFileSync(written, "utf8") : undefined,
    cards: () => cards,
    modelRequests: () => fake.requests,
    runTurn: async (mode) => {
      const settings: TurnSettings = {
        ...TURN_SETTINGS,
        generationMode: "vibe",
        mode,
        codexModel: CHOSEN_MODEL,
        codexEffort: CHOSEN_EFFORT,
      };
      for await (const _event of session.runTurn(
        { text: "write the file", attachments: [] },
        settings,
      )) {
      }
    },
    close: async () => {
      await session.dispose();
      await registry.dispose();
      await fake.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
