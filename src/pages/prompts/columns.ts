import { DefaultDisplays } from "@antelopejs/interface-dms/base";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types";
import type { TableViewSourceColumn } from "@antelopejs/interface-dms/base/table-view/source";
import { I18N_SECTIONS } from "../../constants/i18n";
import { RUN_OUTCOMES, SCHEDULE_STATES } from "../../constants/prompts";
import { i18nKey } from "../../vocabulary";

const SECTION = I18N_SECTIONS.PROMPTS;
const NAME_COLUMN_SIZE = 280;
const SCHEDULE_COLUMN_SIZE = 260;
const PILL_COLUMN_SIZE = 170;
const DATE_COLUMN_SIZE = 140;
/** A run due sooner than this reads in the warning tone. */
const SOON_MS = 3_600_000;

function text(...segments: string[]): string {
  return i18nKey(SECTION, ...segments);
}

function columnName(column: string): string {
  return text("columns", column);
}

const STATE_ICONS = { active: "i-ph-play-circle", paused: "i-ph-pause-circle" };
const OUTCOME_ICONS = {
  completed: "i-ph-check-circle",
  failed: "i-ph-x-circle",
};

/** The Prompts page's columns: the prompt, its schedule, where it stands, its runs. */
export const PROMPT_COLUMNS = {
  name: {
    name: columnName("name"),
    type: new DefaultDataTypes.StringType(),
    display: new DefaultDisplays.TwoLineDisplay({ subField: "excerpt" }),
    sortable: true,
    size: NAME_COLUMN_SIZE,
    order: 1,
  },
  schedule: {
    name: columnName("schedule"),
    type: new DefaultDataTypes.StringType(),
    display: new DefaultDisplays.TwoLineDisplay({
      emptyLabel: text("schedule", "none"),
    }),
    size: SCHEDULE_COLUMN_SIZE,
    order: 2,
  },
  state: {
    name: columnName("state"),
    type: new DefaultDataTypes.SelectType({
      items: SCHEDULE_STATES.map((state) => ({
        value: state,
        label: text("state", state),
        icon: STATE_ICONS[state],
      })),
    }),
    display: new DefaultDisplays.StatusPillDisplay({
      tones: { active: "success", paused: "warning" },
      subField: "stateReason",
    }),
    size: PILL_COLUMN_SIZE,
    order: 3,
  },
  lastRunOutcome: {
    name: columnName("last_run"),
    type: new DefaultDataTypes.SelectType({
      items: RUN_OUTCOMES.map((outcome) => ({
        value: outcome,
        label: text("last_run", outcome),
        icon: OUTCOME_ICONS[outcome],
      })),
    }),
    display: new DefaultDisplays.StatusPillDisplay({
      tones: { completed: "success", failed: "error" },
      subField: "lastRunAt",
      subTone: "muted",
    }),
    size: PILL_COLUMN_SIZE,
    order: 4,
  },
  nextRunAt: {
    name: columnName("next_run"),
    type: new DefaultDataTypes.DateType(),
    display: new DefaultDisplays.RelativeDateDisplay({
      emptyLabel: text("next_run", "none"),
      emptyTone: "dimmed",
      soonWithinMs: SOON_MS,
    }),
    sortable: true,
    size: DATE_COLUMN_SIZE,
    order: 5,
  },
} satisfies Record<string, TableViewSourceColumn>;
