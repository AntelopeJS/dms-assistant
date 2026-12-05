import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createQuestionBus,
  type PendingQuestion,
} from "../../src/agent/question-bus.js";
import { ASK_USER_RESULT_SKIPPED } from "../../src/constants/mcp.js";
import type { JsonValue } from "../../src/protocol/json.js";
import { CODEX_USER_INPUT_METHOD } from "../../src/providers/codex/user-input.js";
import { readServerRequest } from "../helpers/codex-dumps.js";
import {
  buildHandler,
  CONVERSATION,
  settings,
} from "../helpers/codex-permission-harness.js";

const RECORDED = readServerRequest(
  "request-user-input.jsonl",
  CODEX_USER_INPUT_METHOD,
);
const RECORDED_CALL = "call-1";
const DECLINED = { answers: {} };
const QUESTION_TIMEOUT_MS = 30;

afterEach(() => vi.restoreAllMocks());

function setup(timeoutMs?: number) {
  const prompts: PendingQuestion[] = [];
  const bus = createQuestionBus({
    onPromptChat: (event) => prompts.push(event),
    timeoutMs,
  });
  const { handler } = buildHandler(
    settings({ mode: "plan" }),
    undefined,
    undefined,
    { requestQuestion: (req) => bus.requestQuestion(req) },
  );
  return { bus, handler, prompts };
}

function withQuestions(questions: JsonValue[]) {
  return {
    id: RECORDED.id,
    method: RECORDED.method,
    params: {
      threadId: "thread",
      turnId: "turn",
      itemId: RECORDED_CALL,
      questions,
      isBlocking: true,
      autoResolutionMs: null,
    },
  };
}

type WireQuestion = {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: { label: string; description: string }[] | null;
};

function question(overrides: Partial<WireQuestion>): WireQuestion {
  return {
    id: "q",
    header: "Header",
    question: "Which one?",
    isOther: true,
    isSecret: false,
    options: [
      { label: "A", description: "first" },
      { label: "B", description: "second" },
    ],
    ...overrides,
  };
}

describe("Codex request_user_input answered on the card", () => {
  it("shows the recorded questions on the card with their headers and options, and answers with the chosen labels keyed by question id, a skipped question reading as ask_user's skip (fails a handler that declines it as an unknown method, one that shows the options reordered or the ids as headers, or one that answers a skip with its answer)", async () => {
    const { bus, handler, prompts } = setup();
    const response = handler.handle(RECORDED);
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    const [prompt] = prompts;
    expect(prompt?.conversationId).toBe(CONVERSATION);
    expect(prompt?.questions).toEqual([
      {
        question: "Which layout should the dashboard use?",
        header: "Layout",
        options: [
          { label: "Cards (Recommended)", description: "One card per KPI." },
          { label: "Table", description: "A dense table of rows." },
        ],
      },
      {
        question: "Which default period?",
        header: "Period",
        options: [
          { label: "Last 7 days", description: "A short window." },
          { label: "Last 30 days", description: "A monthly window." },
          { label: "Year to date", description: "Since January." },
        ],
      },
    ]);
    bus.resolveQuestion(prompt?.requestId ?? "", {
      answers: ["Cards (Recommended)", "Last 30 days"],
      skipped: [false, true],
    });
    expect(await response).toEqual({
      answers: {
        layout: { answers: ["Cards (Recommended)"] },
        period: { answers: [ASK_USER_RESULT_SKIPPED] },
      },
    });
  });

  it("answers a typed answer as it is, and keeps a question left without an answer out of the response (fails a handler that restricts answers to the listed options or invents one)", async () => {
    const { bus, handler, prompts } = setup();
    const response = handler.handle(RECORDED);
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    bus.resolveQuestion(prompts[0]?.requestId ?? "", {
      answers: ["Something else entirely"],
      skipped: [false, false],
    });
    expect(await response).toEqual({
      answers: { layout: { answers: ["Something else entirely"] } },
    });
  });
});

describe("Codex request_user_input declined", () => {
  it("declines when the conversation's turn ends with the card open (fails a handler that waits for an answer nobody can give)", async () => {
    const { bus, handler, prompts } = setup();
    const response = handler.handle(RECORDED);
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    bus.cancelConversation(CONVERSATION);
    expect(await response).toEqual(DECLINED);
    expect(bus.countPending()).toBe(0);
  });

  it("ties the card to the request's item, so the end of that call closes it (fails a handler that sends no call id)", async () => {
    const { bus, handler, prompts } = setup();
    const response = handler.handle(RECORDED);
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    bus.cancelCall(CONVERSATION, RECORDED_CALL);
    expect(await response).toEqual(DECLINED);
  });

  it("declines a card nobody answered before its timeout (fails a handler that answers a timeout with an empty choice)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { handler } = setup(QUESTION_TIMEOUT_MS);
    expect(await handler.handle(RECORDED)).toEqual(DECLINED);
  });

  it("declines a request that arrives after the turn was interrupted without showing a card, and shows one again once the next turn resumes (fails a handler that prompts for a dead turn, or one that stays refused after resume)", async () => {
    const { bus, handler, prompts } = setup();
    handler.cancelPending();
    expect(await handler.handle(RECORDED)).toEqual(DECLINED);
    expect(prompts).toHaveLength(0);
    handler.resume();
    const response = handler.handle(RECORDED);
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    bus.cancelConversation(CONVERSATION);
    expect(await response).toEqual(DECLINED);
  });

  it("declines without a card when none is wired (fails a handler that crashes or hangs without a question bus)", async () => {
    const { handler } = buildHandler(settings({ mode: "plan" }));
    expect(await handler.handle(RECORDED)).toEqual(DECLINED);
  });

  it.each([
    ["a question without options", [question({ options: null })]],
    [
      "a question with one option",
      [question({ options: [{ label: "A", description: "only" }] })],
    ],
    [
      "a question with five options",
      [
        question({
          options: ["A", "B", "C", "D", "E"].map((label) => ({
            label,
            description: label,
          })),
        }),
      ],
    ],
    ["a secret question", [question({ isSecret: true })]],
    ["five questions", ["a", "b", "c", "d", "e"].map((id) => question({ id }))],
    ["no question", []],
    ["a question that is not an object", ["Which one?"]],
  ])(
    "declines %s with a warning and without a card, rather than showing it half (fails a handler that drops what the card cannot show, or one that shows the rest)",
    async (_name, questions) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { handler, prompts } = setup();
      expect(await handler.handle(withQuestions(questions))).toEqual(DECLINED);
      expect(prompts).toHaveLength(0);
      expect(warn).toHaveBeenCalledOnce();
    },
  );

  it("declines params it cannot parse with a warning and without a card (fails a handler that reads fields of an unchecked payload)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { handler, prompts } = setup();
    expect(
      await handler.handle({ ...RECORDED, params: { questions: "none" } }),
    ).toEqual(DECLINED);
    expect(prompts).toHaveLength(0);
    expect(warn).toHaveBeenCalledOnce();
  });
});
