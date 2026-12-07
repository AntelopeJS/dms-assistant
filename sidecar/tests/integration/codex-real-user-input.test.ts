import { afterEach, describe, expect, it } from "vitest";
import { resolveCodexInstallation } from "../../src/providers/codex/resolve-binary.js";
import type {
  CapturedModelRequest,
  FakeModelTurn,
  FakeUserInputQuestion,
} from "../helpers/fake-responses.js";
import {
  openRealCodexRun,
  type RealCodexRun,
} from "../helpers/real-codex-harness.js";

const TEST_TIMEOUT_MS = 120_000;

const ASKED: FakeUserInputQuestion[] = [
  {
    id: "layout",
    header: "Layout",
    question: "Which layout should the dashboard use?",
    options: [
      { label: "Cards (Recommended)", description: "One card per KPI." },
      { label: "Table", description: "A dense table of rows." },
    ],
  },
];

function asksThenFinishes(request: CapturedModelRequest): FakeModelTurn {
  return request.endsWithToolOutput
    ? { kind: "say", text: "done" }
    : { kind: "request_user_input", questions: ASKED };
}

const installation = resolveCodexInstallation();

describe.skipIf(installation === undefined)(
  "real Codex app-server asking the person through request_user_input",
  () => {
    let run: RealCodexRun | undefined;

    afterEach(async () => {
      await run?.close();
      run = undefined;
    });

    it(
      "shows the question the model asks in Plan mode on the chat's card and hands the model the chosen answer as the tool's output (fails a provider that declines request_user_input as an unknown method, which shows no card and gives the model an empty answer)",
      async () => {
        run = await openRealCodexRun(asksThenFinishes, () => ({
          answers: ["Table"],
          skipped: [false],
        }));
        await run.runTurn("plan");
        const [card] = run.cards();
        expect(card?.questions.map((question) => question.header)).toEqual([
          "Layout",
        ]);
        expect(
          card?.questions[0]?.options.map((option) => option.label),
        ).toEqual(["Cards (Recommended)", "Table"]);
        expect(run.modelRequests().at(-1)?.lastToolOutput).toBe(
          JSON.stringify({ answers: { layout: { answers: ["Table"] } } }),
        );
      },
      TEST_TIMEOUT_MS,
    );

    it(
      "shows the card and gives the model an empty answer when it ends unanswered (fails a provider that answers with a choice nobody made, or one that shows no card)",
      async () => {
        run = await openRealCodexRun(asksThenFinishes, () => null);
        await run.runTurn("plan");
        expect(run.cards()).toHaveLength(1);
        expect(run.modelRequests().at(-1)?.lastToolOutput).toBe(
          JSON.stringify({ answers: {} }),
        );
      },
      TEST_TIMEOUT_MS,
    );
  },
);
