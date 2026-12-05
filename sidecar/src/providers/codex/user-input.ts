import { z } from "zod";
import type {
  QuestionAnswers,
  QuestionRequest,
} from "../../agent/question-bus.js";
import { CODEX_LOG_PREFIX } from "../../constants/codex.js";
import { ASK_USER_RESULT_SKIPPED } from "../../constants/mcp.js";
import { QuestionSchema, type QuestionType } from "../../protocol/events.js";
import type { v2 } from "./protocol/index.js";

/** The server request Codex sends when the model calls `request_user_input`. */
export const CODEX_USER_INPUT_METHOD = "item/tool/requestUserInput";

/** What Codex reads as "the user gave no answer": the same shape as an empty reply. */
export const DECLINED_USER_INPUT: v2.ToolRequestUserInputResponse = {
  answers: {},
};

/** The fields of the request the sidecar reads, parsed where the request arrives. */
export const userInputParamsSchema = z.object({
  itemId: z.string(),
  questions: z.array(
    z.object({
      id: z.string(),
      header: z.string(),
      question: z.string(),
      isSecret: z.boolean(),
      options: z
        .array(z.object({ label: z.string(), description: z.string() }))
        .nullable(),
    }),
  ),
});

type UserInputParams = z.infer<typeof userInputParamsSchema>;

const cardQuestionsSchema = z.array(QuestionSchema).min(1).max(4);

/** What the sidecar does with one `request_user_input` request. */
export type UserInputVerdict =
  | {
      action: "ask";
      callId: string;
      /** The card's questions, in the order of `questionIds`. */
      questions: QuestionType[];
      /** Codex's id for each question, which keys its answer. */
      questionIds: string[];
    }
  | { action: "decline"; reason: string };

function declined(reason: string): UserInputVerdict {
  return { action: "decline", reason };
}

/**
 * Parses the request into the question card's shape. A request the card cannot
 * show whole (a secret question, a question without 2-4 options, more than 4
 * questions, or params that do not parse) is declined rather than shown half.
 */
export function decideUserInput(
  params: UserInputParams | undefined,
): UserInputVerdict {
  if (params === undefined) {
    return declined("declined a malformed request_user_input request");
  }
  const { itemId, questions } = params;
  if (questions.some((question) => question.isSecret)) {
    return declined("declined a request_user_input request for a secret");
  }
  const card = cardQuestionsSchema.safeParse(
    questions.map(({ question, header, options }) => ({
      question,
      header,
      options,
    })),
  );
  if (!card.success) {
    return declined(
      "declined a request_user_input request the question card cannot show: it needs 1-4 questions with 2-4 options each",
    );
  }
  return {
    action: "ask",
    callId: itemId,
    questions: card.data,
    questionIds: questions.map((question) => question.id),
  };
}

/**
 * The answer Codex reads: each answered question's choice, and for a skipped
 * one the words `ask_user` gives the model. A cancelled or timed-out card
 * (`null`) declines the whole request.
 */
export function userInputResponse(
  questionIds: readonly string[],
  reply: QuestionAnswers,
): v2.ToolRequestUserInputResponse {
  if (reply === null) return DECLINED_USER_INPUT;
  const answers: v2.ToolRequestUserInputResponse["answers"] = {};
  questionIds.forEach((id, index) => {
    if (reply.skipped[index] === true) {
      answers[id] = { answers: [ASK_USER_RESULT_SKIPPED] };
      return;
    }
    const answer = reply.answers[index];
    if (answer !== undefined) answers[id] = { answers: [answer] };
  });
  return { answers };
}

export interface UserInputDeps {
  conversationId: string;
  requestQuestion?: (req: QuestionRequest) => Promise<QuestionAnswers>;
}

/**
 * Shows the request's questions on the chat's question card and answers with
 * what the user chose. Declines when the turn was interrupted, when no card is
 * wired, when the card cannot show the request, and when the card ends
 * unanswered.
 */
export async function answerUserInput(
  deps: UserInputDeps,
  params: UserInputParams | undefined,
  isInterrupted: boolean,
): Promise<v2.ToolRequestUserInputResponse> {
  if (isInterrupted || deps.requestQuestion === undefined) {
    return DECLINED_USER_INPUT;
  }
  const verdict = decideUserInput(params);
  if (verdict.action === "decline") {
    console.warn(`${CODEX_LOG_PREFIX} ${verdict.reason}`);
    return DECLINED_USER_INPUT;
  }
  const reply = await deps.requestQuestion({
    conversationId: deps.conversationId,
    questions: verdict.questions,
    callId: verdict.callId,
  });
  return userInputResponse(verdict.questionIds, reply);
}
