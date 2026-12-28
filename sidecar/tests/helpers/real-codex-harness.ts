import { existsSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { removeCodexFolder } from "./codex-home.js";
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
import type { SkillSource } from "../../src/skills/types.js";
import type { ChatMode, TurnSettings } from "../../src/state/settings-types.js";
import type { TokenUsage } from "../../src/state/types.js";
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

const WRITTEN_FILE = "hello.txt";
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

/** What a run starts from, when it is not a fresh project. */
export interface RealCodexRunOptions {
  /**
   * The project directory of an earlier run, left by its `close()`: this run
   * opens over it, the way a restarted sidecar does. Its `close()` leaves it too.
   */
  directory?: string;
  /** The session id the earlier run reported: the session opens on that thread. */
  savedSessionId?: string;
  /** The skills the session loads. */
  skillDirs?: SkillSource[];
  /** Whether the session also loads the machine's own skills; not when left out. */
  allowsLocalSkills?: boolean;
  /** The person's answer to every permission prompt; approved when left out. */
  isApproved?: boolean;
}

/** What a turn of the real app-server did, as the person and the project saw it. */
export interface RealCodexRun {
  /** The project directory the run works in, with the state directory under it. */
  directory: string;
  /** The thread id the provider last reported as the session to save. */
  savedSessionId: () => string | undefined;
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
  /** The tokens the provider reported, one entry per report. */
  tokenUsages: () => TokenUsage[];
  /** Runs one turn in the chat mode, on the chosen model and effort. */
  runTurn: (mode: ChatMode, text?: string) => Promise<void>;
  close: () => Promise<void>;
}

/**
 * A real Codex app-server, driven through the provider the way a chat drives
 * it, with the fake Responses endpoint in place of the ChatGPT plan's.
 */
export async function openRealCodexRun(
  script: (request: CapturedModelRequest) => FakeModelTurn,
  answerCard: (req: QuestionRequest) => QuestionAnswers = () => null,
  options: RealCodexRunOptions = {},
): Promise<RealCodexRun> {
  const directory =
    options.directory ??
    (await mkdtemp(join(tmpdir(), "dms-assistant-real-codex-")));
  let savedSessionId: string | undefined;
  const written = join(directory, WRITTEN_FILE);
  const fake: FakeResponses = await startFakeResponses(script);
  const checkpoints: boolean[] = [];
  const cards: QuestionRequest[] = [];
  const tokenUsages: TokenUsage[] = [];
  const sessionSettings = {
    ...TURN_SETTINGS,
    allowLocalSkills: options.allowsLocalSkills ?? false,
  };
  let prompts = 0;
  const { bus } = createTestBus();
  vi.spyOn(bus, "requestPermission").mockImplementation(() => {
    prompts += 1;
    return Promise.resolve(
      options.isApproved === false
        ? { isAllowed: false, allowedBy: "denied" }
        : { isAllowed: true, allowedBy: "approved" },
    );
  });
  const registry: McpHttpRegistry = createMcpHttpRegistry();
  const provider = createCodexProvider({
    settings: sessionSettings,
    skillDirs: options.skillDirs,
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
    settings: sessionSettings,
    permissionBus: bus,
    savedSessionId: options.savedSessionId,
    onSessionSaved: (id) => {
      savedSessionId = id;
    },
    requestQuestion: (req) => {
      cards.push(req);
      return Promise.resolve(answerCard(req));
    },
    beforeMutation: () => {
      checkpoints.push(existsSync(written));
      return Promise.resolve();
    },
    onTokenUsage: (usage) => tokenUsages.push(usage),
    onDisposed: () => {},
  });
  return {
    directory,
    savedSessionId: () => savedSessionId,
    prompts: () => prompts,
    fileAtCheckpoint: () => checkpoints,
    writtenText: () =>
      existsSync(written) ? readFileSync(written, "utf8") : undefined,
    cards: () => cards,
    modelRequests: () => fake.requests,
    tokenUsages: () => tokenUsages,
    runTurn: async (mode, text = "write the file") => {
      const settings: TurnSettings = {
        ...sessionSettings,
        generationMode: "vibe",
        mode,
        codexModel: CHOSEN_MODEL,
        codexEffort: CHOSEN_EFFORT,
      };
      for await (const _event of session.runTurn(
        { text, attachments: [] },
        settings,
      )) {
      }
    },
    close: async () => {
      await session.dispose();
      await registry.dispose();
      await fake.close();
      if (options.directory === undefined) {
        await removeCodexFolder(directory);
      }
    },
  };
}
