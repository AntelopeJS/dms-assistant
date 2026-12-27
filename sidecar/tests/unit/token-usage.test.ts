import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ModelUsage,
  NonNullableUsage,
  SDKMessage,
  SDKResultSuccess,
} from "@anthropic-ai/claude-agent-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extractTokenUsage } from "../../src/providers/claude/adapter.js";
import { createInputQueue } from "../../src/providers/claude/input-queue.js";
import { createModelTrack } from "../../src/providers/claude/model-fallback.js";
import {
  type StreamBackend,
  toRunnerEvents,
} from "../../src/providers/claude/session-stream.js";
import {
  type ConversationStore,
  createConversationStore,
} from "../../src/state/conversations.js";
import { createStore } from "../../src/state/store.js";
import type { TokenUsage } from "../../src/state/types.js";
import { query as mockQuery } from "../fixtures/mock-claude/index.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

const TMP_PREFIX = "dms-assistant-usage-";
const STATE_FILE = "state.json";
const CONVERSATION_ID = "conv-usage-1";
const FAST_DEBOUNCE_MS = 10;

const IDENTITY = {
  uuid: "00000000-0000-4000-8000-000000000000",
  session_id: "session-1",
} as const;

const EMPTY_USAGE: NonNullableUsage = {
  cache_creation: {
    ephemeral_1h_input_tokens: 0,
    ephemeral_5m_input_tokens: 0,
  },
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  inference_geo: "",
  input_tokens: 0,
  iterations: [],
  output_tokens: 0,
  server_tool_use: { web_fetch_requests: 0, web_search_requests: 0 },
  service_tier: "standard",
  speed: "standard",
};

function modelUsageOf(inputTokens: number, outputTokens: number): ModelUsage {
  return {
    inputTokens,
    outputTokens,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    webSearchRequests: 0,
    costUSD: 0,
    contextWindow: 200_000,
    maxOutputTokens: 32_000,
  };
}

/** A turn whose own calls cost `own` tokens, once the session has cost `running` in all. */
function turnResult(own: number, running: number): SDKResultSuccess {
  return {
    ...resultMessage({ input_tokens: own }),
    modelUsage:
      running === 0 ? {} : { "claude-main": modelUsageOf(running, 0) },
  };
}

/** What a session counts for each of these results, streamed by the CLI in order. */
async function countedOf(
  isResumed: boolean,
  results: SDKResultSuccess[],
): Promise<TokenUsage[]> {
  const dir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
  const scriptPath = join(dir, "results.json");
  await writeFile(scriptPath, JSON.stringify(results));
  const backend: StreamBackend = {
    output: mockQuery({ prompt: "go", scriptPath }),
    queue: createInputQueue(),
    live: { settings: TURN_SETTINGS },
    lastTurn: null,
    sessionId: isResumed ? IDENTITY.session_id : null,
    model: createModelTrack(),
  };
  const counted: TokenUsage[] = [];
  for await (const _event of toRunnerEvents(backend, {
    onTokenUsage: (usage) => counted.push(usage),
  })) {
  }
  await rm(dir, { recursive: true, force: true });
  return counted;
}

const totalsOf = async (isResumed: boolean, results: SDKResultSuccess[]) =>
  (await countedOf(isResumed, results)).map((usage) => usage.totalTokens);

function resultMessage(usage: Partial<NonNullableUsage>): SDKResultSuccess {
  return {
    type: "result",
    subtype: "success",
    duration_ms: 0,
    duration_api_ms: 0,
    is_error: false,
    num_turns: 1,
    result: "",
    stop_reason: null,
    total_cost_usd: 0,
    usage: { ...EMPTY_USAGE, ...usage },
    modelUsage: {},
    permission_denials: [],
    ...IDENTITY,
  };
}

const NON_RESULT_MESSAGE: SDKMessage = {
  type: "tool_progress",
  tool_use_id: "tool-1",
  tool_name: "Bash",
  parent_tool_use_id: null,
  elapsed_time_seconds: 1,
  ...IDENTITY,
};

describe("token usage extraction", () => {
  it("counts cached and cache-write input as input, and keeps cache reads apart (fails when cache reads are lost or counted as new)", () => {
    const usage = extractTokenUsage(
      resultMessage({
        input_tokens: 100,
        cache_read_input_tokens: 20,
        cache_creation_input_tokens: 5,
        output_tokens: 30,
      }),
    );
    expect(usage).toEqual({
      inputTokens: 125,
      outputTokens: 30,
      totalTokens: 155,
      cacheReadTokens: 20,
    });
  });

  it("ignores any message that is not the turn result", () => {
    expect(extractTokenUsage(NON_RESULT_MESSAGE)).toBeNull();
  });

  it("survives a result with no usage block", () => {
    const message = resultMessage({});
    Reflect.deleteProperty(message, "usage");
    expect(extractTokenUsage(message)).toBeNull();
  });
});

describe("the usage of a Claude session", () => {
  it("counts sub-agents once over the turns (fails a count of the main agent alone, or of the running total at every turn)", async () => {
    expect(
      await totalsOf(false, [
        turnResult(30, 60),
        turnResult(15, 75),
        turnResult(30, 120),
      ]),
    ).toEqual([60, 15, 45]);
  });

  it("adds up every model, cache writes and cache reads (fails a count of one model or of new input alone)", async () => {
    const message = {
      ...resultMessage({ input_tokens: 10, output_tokens: 5 }),
      modelUsage: {
        "claude-main": {
          ...modelUsageOf(10, 5),
          cacheReadInputTokens: 100,
          cacheCreationInputTokens: 20,
        },
        "claude-sub": modelUsageOf(7, 3),
      },
    };
    expect(await countedOf(false, [message])).toEqual([
      {
        inputTokens: 137,
        outputTokens: 8,
        totalTokens: 145,
        cacheReadTokens: 100,
      },
    ]);
  });

  it("counts no earlier turn again when it opens on a resumed session (fails a first result read as new in full)", async () => {
    expect(
      await totalsOf(true, [
        turnResult(0, 0),
        turnResult(30, 240),
        turnResult(30, 285),
      ]),
    ).toEqual([0, 30, 45]);
  });

  it("counts nothing twice around a result without a running total, and keeps counting after the total starts over (fails a total compared with the last result alone)", async () => {
    expect(
      await totalsOf(false, [
        turnResult(30, 60),
        turnResult(5, 0),
        turnResult(15, 80),
      ]),
    ).toEqual([60, 5, 15]);
    expect(
      await totalsOf(false, [turnResult(30, 60), turnResult(15, 15)]),
    ).toEqual([60, 15]);
  });
});

describe("conversation usage and provider", () => {
  let dir: string;
  let store: ConversationStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
    store = createConversationStore({
      store: createStore({
        filePath: join(dir, STATE_FILE),
        debounceMs: FAST_DEBOUNCE_MS,
      }),
    });
  });

  afterEach(async () => {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });

  it("accumulates usage, cache reads included, across turns (fails when a turn's cache reads are dropped)", () => {
    store.addTokenUsage(CONVERSATION_ID, {
      inputTokens: 10,
      outputTokens: 2,
      totalTokens: 12,
      cacheReadTokens: 4,
    });
    store.addTokenUsage(CONVERSATION_ID, {
      inputTokens: 5,
      outputTokens: 3,
      totalTokens: 8,
      cacheReadTokens: 1,
    });
    expect(store.get(CONVERSATION_ID)?.tokenUsage).toEqual({
      inputTokens: 15,
      outputTokens: 5,
      totalTokens: 20,
      cacheReadTokens: 5,
    });
    expect(store.list(null)[0]).toMatchObject({
      totalTokens: 20,
      cacheReadTokens: 5,
    });
  });

  it("reads a conversation stored before cache reads were counted, with none (fails when the older conversation is set aside)", async () => {
    await writeFile(
      join(dir, STATE_FILE),
      JSON.stringify({
        conversations: {
          [CONVERSATION_ID]: {
            messages: [],
            createdAtMs: 1,
            updatedAtMs: 1,
            tokenUsage: { inputTokens: 9, outputTokens: 1, totalTokens: 10 },
            usageLog: [
              {
                inputTokens: 9,
                outputTokens: 1,
                totalTokens: 10,
                timestampMs: 1,
              },
            ],
          },
        },
      }),
    );
    await store.loadFromDisk();
    expect(store.get(CONVERSATION_ID)?.tokenUsage).toEqual({
      inputTokens: 9,
      outputTokens: 1,
      totalTokens: 10,
      cacheReadTokens: 0,
    });
  });

  it("records which provider produced the transcript", () => {
    store.markProvider(CONVERSATION_ID, "codex");
    expect(store.get(CONVERSATION_ID)?.provider).toBe("codex");
    store.markProvider(CONVERSATION_ID, "claude");
    expect(store.get(CONVERSATION_ID)?.provider).toBe("claude");
  });
});
