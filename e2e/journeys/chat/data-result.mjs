import { pageHas } from "../../ai.mjs";
import { MS_MINUTE, conversation, seedStore, toolResult, toolUse, userMessage } from "../../seed.mjs";
import { openChat } from "./panel.mjs";

/** @typedef {import("../../ai.mjs").Ctx} Ctx */

const QUESTION = "Total sales per region";
const COMPUTE = "data_compute";
const WARNING = "The dataset sales was dropped: load it again.";
const RECORDS = { result: [{ region: "North", total: 120 }, { region: "South", total: 80 }], warning: WARNING };
const GROUPING = { result: { "A-north": 120, "A-south": 80 } };
const SENT_TO_USER = JSON.stringify({ delivery: "user", note: "What the script returned went to the user, and not to you." });
const HISTORY = { role: "button", name: "Conversations", exact: true };

/**
 * Stores an Analyst conversation of the administrator whose `data_compute` calls the DMS answered with values only the owner sees.
 *
 * @param {Ctx} ctx The journey
 * @returns {Promise<void>}
 */
async function seedDataResults(ctx) {
  const at = Date.now() - 10 * MS_MINUTE;
  const messages = [
    userMessage(QUESTION, at),
    toolUse("compute-1", COMPUTE, { script: "rows.groupBy('region')" }, at + 1000),
    toolResult("compute-1", at + 2000, { content: SENT_TO_USER }),
    { role: "data_result", content: JSON.stringify(RECORDS), callId: "compute-1", timestampMs: at + 2500 },
    toolUse("compute-2", COMPUTE, { script: "rows.countBy('segment')" }, at + 3000),
    toolResult("compute-2", at + 4000, { content: SENT_TO_USER }),
    { role: "data_result", content: JSON.stringify(GROUPING), callId: "compute-2", timestampMs: at + 4500 },
  ];
  const ownerId = ctx.state.accounts.admin.userId;
  await seedStore(ctx, { conversations: { "conv-strict": conversation(messages, { assistant: "analyst", ownerId }) } });
}

/** Journeys of the card a strict workspace's `data_compute` answer is drawn on. */
export const dataResultJourneys = [
  {
    id: "a-strict-mode-value-is-drawn-on-the-only-you-see-this-card-when-the-owner-opens-the-conversation",
    title: "the owner reopens an Analyst conversation holding the values the DMS answered to data_compute; the chat draws each on a card labelled Only you see this, with the hint that the AI did not receive it, the records as a table with the warning, and the grouping as key and value rows",
    entryPoint: "the chat panel's conversations drawer, the data_result message of a stored conversation",
    frontend: "dev",
    async run(/** @type {Ctx} */ ctx) {
      await seedDataResults(ctx);
      const tab = await openChat(ctx);
      await tab.click(HISTORY);
      await tab.click({ role: "button", name: new RegExp(QUESTION) });
      await ctx.verify("the cards of the conversation", [
        tab.visible({ role: "note", name: "Only you see this" }, { timeoutMs: 30_000 }),
        pageHas(tab, "the hint says the AI received only a note", /The AI did not receive this result, only a note that it was sent to you\./),
        tab.visible({ role: "columnheader", name: "region", exact: true }),
        tab.visible({ role: "cell", name: "North", exact: true }),
        tab.visible({ role: "cell", name: "120", exact: true }),
        pageHas(tab, "the warning under the records", new RegExp(WARNING.replace(/\./g, "\\."))),
        tab.visible({ role: "rowheader", name: "A-north", exact: true }),
        tab.visible({ role: "cell", name: "80", exact: true }),
      ]);
    },
  },
];
