import { check } from "../../ai.mjs";
import { scriptedTurn, withMockClaude } from "./mock-claude.mjs";
import { openChat, send, TURN_TIMEOUT_MS } from "./panel.mjs";

/**
 * @typedef {import("../../ai.mjs").Ctx} Ctx
 * @typedef {{ list: number, scrollport: number, scrolls: boolean, widestItem: number, composerRight: number, panelRight: number }} Measure
 */

const LONG = 300;
const TOLERANCE_PX = 1;
const LONG_LINE = "x".repeat(LONG);
const LONG_URL = `https://example.com/${"u".repeat(LONG - 20)}`;
const LONG_CODE = "c".repeat(LONG);
const WIDE_TABLE = ["| a | b | c | d | e | f | g | h |", "| - | - | - | - | - | - | - | - |", `| ${Array.from({ length: 8 }, () => "w".repeat(60)).join(" | ")} |`].join("\n");
const REPLY = ["Here is a long line:\n\n", `\`\`\`\n${LONG_LINE}\n\`\`\`\n\n`, `A long link: ${LONG_URL}\n\n`, `Some long code: \`${LONG_CODE}\`\n\n`, `${WIDE_TABLE}\n\n`, "That is all."];

/**
 * What the reply's width does to the panel, measured in the page.
 *
 * @returns {Measure} The measures
 */
function measure() {
  const list = document.querySelector(".message-list");
  const scrollport = list?.parentElement;
  const composer = document.querySelector(".cb-input");
  const panel = document.querySelector("[data-dms-side-panel]");
  const listWidth = list?.getBoundingClientRect().width ?? Number.NaN;
  return {
    list: listWidth,
    scrollport: scrollport?.clientWidth ?? Number.NaN,
    scrolls: Boolean(scrollport) && scrollport.scrollWidth > scrollport.clientWidth + 1,
    widestItem: Math.max(0, ...[...document.querySelectorAll(".message-item")].map((item) => item.getBoundingClientRect().width)),
    composerRight: composer?.getBoundingClientRect().right ?? Number.NaN,
    panelRight: panel?.getBoundingClientRect().right ?? Number.NaN,
  };
}

/** Journeys of the message list: what a long reply may and may not widen. */
export const overflowJourneys = [
  {
    id: "a-reply-with-long-code-lines-urls-and-tables-never-widens-the-chat-or-pushes-the-composer-out",
    title: "on the development dashboard at 1440 pixels Claude (the fake provider) replies with a 300-character code line, a 300-character URL, 300 characters of inline code and a wide table; the message list keeps the width it had before the reply, no message is wider than the list, and the composer stays inside the side panel",
    entryPoint: "the chat panel's message list and its Markdown blocks",
    frontend: "dev",
    async run(/** @type {Ctx} */ ctx) {
      await withMockClaude(ctx, scriptedTurn({ reply: REPLY, usage: { input: 10, output: 5 } }), async () => {
        const tab = await openChat(ctx);
        await tab.page.setViewportSize({ width: 1440, height: 900 });
        await tab.page.evaluate(`(() => {
          const measure = ${measure.toString()};
          window.dmsFirstList = null;
          new MutationObserver(() => {
            if (window.dmsFirstList === null && document.querySelector(".message-list")) window.dmsFirstList = measure();
          }).observe(document.body, { childList: true, subtree: true });
        })()`);
        await send(tab, "Show me long things");
        await ctx.verify("the reply rendered", [tab.shows(/15 tokens · this chat/, { timeoutMs: TURN_TIMEOUT_MS }), tab.shows(/That is all\./)], { critical: true });
        /** @type {Measure | null} */
        const before = await tab.page.evaluate("window.dmsFirstList");
        const after = await tab.page.evaluate(measure);
        if (before === null) throw new Error("the message list was never drawn");
        await ctx.verify("a long reply stays inside the panel", [
          check("the message list keeps its width", Math.abs(after.list - before.list) <= TOLERANCE_PX, { before: before.list, after: after.list }),
          check("no message is wider than the list", after.widestItem <= after.list + TOLERANCE_PX, after),
          check("the message list does not scroll sideways", !after.scrolls, after),
          check("the composer's right edge stays inside the side panel", after.composerRight <= after.panelRight + TOLERANCE_PX, after),
        ]);
      });
    },
  },
];
