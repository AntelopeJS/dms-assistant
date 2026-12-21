import { guarded } from "../guard.mjs";
import { byRunner } from "../runner.mjs";
import { ai, check, freshSidecar, list, member, pageHas, pick, same, text } from "../ai.mjs";

/** @typedef {import("../ai.mjs").Ctx} Ctx */

const ASSISTANT = "ai.assistant";
const SCHEDULES_MAX = 10;

/** @param {Ctx} ctx @param {string} who @param {Record<string, unknown>} body */
function create(ctx, who, body) {
  return ai(ctx, `${who} saves ${String(body.name)}`, "POST", "/prompts", { body, as: who });
}

export const { journeys, integrationJourneys } = byRunner(
  guarded([
  {
    id: "a-members-saved-prompts-are-their-own",
    integration: true,
    title: "a member holding the assistant permission saves, renames, schedules, pauses, resumes and deletes their prompts; another member reads none of them and gets 404 on each; a member without the permission gets 403",
    entryPoint: "GET, POST /ai/prompts, PUT, DELETE /ai/prompts/:id, POST /ai/prompts/:id/pause and /resume",
    async run(/** @type {Ctx} */ ctx) {
      await freshSidecar(ctx);
      await member(ctx, "alice", [ASSISTANT]);
      await member(ctx, "bob", [ASSISTANT]);
      await member(ctx, "plain", []);
      const saved = await create(ctx, "alice", { name: "Weekly sales", text: "Sum up the week's sales", schedule: { frequency: "weekly", time: "09:00", weekday: 1 } });
      const id = text(saved.body, "_id");
      const duplicate = await create(ctx, "alice", { name: "Weekly sales", text: "again" });
      const invalid = await create(ctx, "alice", { name: "Hourly", text: "t", schedule: { frequency: "hourly", minute: 60 } });
      const renamed = await ai(ctx, "alice renames it", "PUT", `/prompts/${id}`, { body: { name: "Monday sales", text: "Sum up the week's sales" }, as: "alice" });
      const paused = await ai(ctx, "alice pauses it", "POST", `/prompts/${id}/pause`, { as: "alice" });
      const resumed = await ai(ctx, "alice resumes it", "POST", `/prompts/${id}/resume`, { as: "alice" });
      const bobs = await ai(ctx, "bob lists his prompts", "GET", "/prompts", { as: "bob" });
      const bobEdits = await ai(ctx, "bob edits alice's prompt", "PUT", `/prompts/${id}`, { body: { name: "x", text: "x" }, as: "bob" });
      const bobPauses = await ai(ctx, "bob pauses alice's prompt", "POST", `/prompts/${id}/pause`, { as: "bob" });
      const bobDeletes = await ai(ctx, "bob deletes alice's prompt", "DELETE", `/prompts/${id}`, { as: "bob" });
      const plain = await ai(ctx, "a member without the permission lists", "GET", "/prompts", { as: "plain" });
      await ctx.verify("alice's prompt", [
        same("saved with its schedule in alice's zone, active", [saved.status, pick(saved.body, "schedule", "frequency"), pick(saved.body, "schedule", "state")], [200, "weekly", "active"]),
        same("a second prompt of the same name is refused on the name", [duplicate.status, text(duplicate.body, "code"), text(duplicate.body, "field")], [409, "duplicate_name", "name"]),
        same("a minute past 59 is refused on the schedule", [invalid.status, text(invalid.body, "field")], [400, "schedule"]),
        same("renaming keeps the schedule", [text(renamed.body, "name"), pick(renamed.body, "schedule", "frequency")], ["Monday sales", "weekly"]),
        same("paused by her, with no next run", [pick(paused.body, "schedule", "state"), pick(paused.body, "schedule", "pausedReason"), pick(paused.body, "schedule", "nextRunAt")], ["paused", "member", null]),
        same("resumed", pick(resumed.body, "schedule", "state"), "active"),
        check("with a next run", text(resumed.body, "schedule", "nextRunAt") !== "", pick(resumed.body, "schedule", "nextRunAt")),
      ]);
      await ctx.verify("the others", [
        same("bob lists none of alice's prompts", list(bobs.body, "results").length, 0),
        same("bob gets 404 on each of her routes", [bobEdits.status, bobPauses.status, bobDeletes.status], [404, 404, 404]),
        same("a member without the assistant permission gets 403", plain.status, 403),
      ]);
      const deleted = await ai(ctx, "alice deletes it", "DELETE", `/prompts/${id}`, { as: "alice" });
      const after = await ai(ctx, "alice lists her prompts", "GET", "/prompts", { as: "alice" });
      await ctx.verify("the delete", [same("answers 204 and leaves no prompt", [deleted.status, list(after.body, "results").length], [204, 0])]);
    },
  },
  {
    id: "ten-schedules-at-most",
    integration: true,
    title: "a member schedules ten prompts, the eleventh schedule is refused with 422 schedule_limit, and an unscheduled prompt still saves",
    entryPoint: "POST /ai/prompts",
    async run(/** @type {Ctx} */ ctx) {
      await freshSidecar(ctx);
      await member(ctx, "alice", [ASSISTANT]);
      const statuses = [];
      for (let index = 0; index < SCHEDULES_MAX; index += 1) {
        statuses.push((await create(ctx, "alice", { name: `Daily ${index}`, text: "t", schedule: { frequency: "daily", time: "08:00" } })).status);
      }
      const eleventh = await create(ctx, "alice", { name: "Daily 10", text: "t", schedule: { frequency: "daily", time: "08:00" } });
      const plain = await create(ctx, "alice", { name: "Unscheduled", text: "t" });
      await ctx.verify("the limit", [
        same("ten schedules save", statuses, Array(SCHEDULES_MAX).fill(200)),
        same("the eleventh is refused", [eleventh.status, text(eleventh.body, "code"), pick(eleventh.body, "params", "max")], [422, "schedule_limit", SCHEDULES_MAX]),
        same("a prompt without a schedule still saves", plain.status, 200),
      ]);
    },
  },
  {
    id: "the-prompts-page-reads-and-writes-through-its-form",
    integration: true,
    title: "the Prompts page's routes list flat rows with the schedule's summary, open the create form in the member's zone, and save its frequency, time and weekday fields as a schedule",
    entryPoint: "GET /ai/prompts-page/rows, /ai/prompts-page/draft, /ai/prompts-page/rows/:id, POST and PUT /ai/prompts-page/rows",
    async run(/** @type {Ctx} */ ctx) {
      await freshSidecar(ctx);
      const draft = await ai(ctx, "the create form's values", "GET", "/prompts-page/draft");
      const created = await ai(ctx, "the form saves a weekly prompt", "POST", "/prompts-page/rows", { body: { name: "Weekly sales", text: "Sum up the sales", frequency: "weekly", time: "09:00", weekday: "1" } });
      const id = text(created.body, "_id");
      const badTime = await ai(ctx, "the form sends a time that does not exist", "POST", "/prompts-page/rows", { body: { name: "Bad", text: "t", frequency: "daily", time: "25:00" } });
      const rows = await ai(ctx, "the table's rows", "GET", "/prompts-page/rows");
      const values = await ai(ctx, "the edit form's values", "GET", `/prompts-page/rows/${id}`);
      const unscheduled = await ai(ctx, "the form removes the schedule", "PUT", `/prompts-page/rows/${id}`, { body: { frequency: "none" } });
      const [row] = list(rows.body, "results");
      await ctx.verify("the page's data", [
        same("the create form starts unscheduled", text(draft.body, "frequency"), "none"),
        same("the form's fields became a weekly schedule", [created.status, pick(created.body, "schedule", "frequency"), pick(created.body, "schedule", "weekday")], [200, "weekly", 1]),
        same("a wrong time is refused on its field", [badTime.status, text(badTime.body, "field")], [400, "time"]),
        same("the row's schedule reads as a summary", pick(row, "schedule", "key"), "$dms_assistant.prompts.schedule.weekly"),
        same("the row's state", pick(row, "state"), "active"),
        same("the edit form reads the fields back", [text(values.body, "frequency"), text(values.body, "time"), text(values.body, "weekday")], ["weekly", "09:00", "1"]),
        same("Not scheduled removes the schedule", pick(unscheduled.body, "schedule"), undefined),
      ]);
    },
  },
  {
    id: "the-prompts-page-starts-empty",
    title: "Assistant › Prompts opens on a new project with its empty state and New prompt",
    entryPoint: "/assistant/prompts",
    async run(/** @type {Ctx} */ ctx) {
      await freshSidecar(ctx);
      const tab = await ctx.tab();
      await tab.signIn("admin");
      await tab.goto("/assistant/prompts");
      await ctx.verify("the page", [
        pageHas(tab, "the empty state", /No saved prompts yet/),
        tab.visible({ role: "button", name: "New prompt" }),
      ]);
    },
  },
  ]),
);

/** The user-facing files these journeys cover, as globs relative to the repository root. */
export const covers = [
  "src/prompts/**",
  "src/routes/prompts.ts",
  "src/db/**",
  "src/pages/prompts/**",
  "sidecar/src/constants/saved-prompts.ts",
  "frontend-vue/app/components/PromptLauncher.vue",
  "frontend-vue/app/views/utils/prompt-launch.ts",
];
