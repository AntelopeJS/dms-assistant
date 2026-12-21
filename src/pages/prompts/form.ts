import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types";
import { Form, type FormField } from "@antelopejs/interface-dms/base";
import { HttpMethod } from "@antelopejs/interface-dms/base/types";
import { I18N_SECTIONS } from "../../constants/i18n";
import {
  MINUTE_MAX,
  PROMPT_NAME_MAX_CHARS,
  PROMPT_TEXT_MAX_CHARS,
  WEEKDAY_MAX,
  WEEKDAY_MIN,
} from "../../constants/prompts";
import { PAGE_ROUTES } from "../../constants/pages";
import { i18nKey } from "../../vocabulary";
import { FORM_FREQUENCIES, NOT_SCHEDULED, weekdayKey } from "./rows";

const TEXT_ROWS = 8;
const SCHEDULED = FORM_FREQUENCIES.filter(
  (frequency) => frequency !== NOT_SCHEDULED,
);

function text(...segments: string[]): string {
  return i18nKey(I18N_SECTIONS.PROMPTS, "form", ...segments);
}

const WEEKDAYS = Array.from(
  { length: WEEKDAY_MAX - WEEKDAY_MIN + 1 },
  (_, index) => String(WEEKDAY_MIN + index),
);

/**
 * The fields of a saved prompt: its name and text, then its schedule. The
 * frequency's first choice is no schedule; the minute, the time and the
 * weekday show only for the frequencies that read them, and the zone, which
 * the member's profile sets, only once there is a schedule.
 */
const PROMPT_FIELDS: FormField[] = [
  {
    id: "name",
    label: text("name"),
    type: new DefaultDataTypes.StringType({
      maxLength: PROMPT_NAME_MAX_CHARS,
      placeholder: text("name_placeholder"),
    }),
    required: true,
  },
  {
    id: "text",
    label: text("text"),
    type: new DefaultDataTypes.StringType({
      textarea: true,
      rows: TEXT_ROWS,
      maxLength: PROMPT_TEXT_MAX_CHARS,
      placeholder: text("text_placeholder"),
    }),
    required: true,
  },
  {
    id: "frequency",
    label: text("frequency"),
    hint: text("frequency_hint"),
    type: new DefaultDataTypes.SelectType({
      items: FORM_FREQUENCIES.map((frequency) => ({
        value: frequency,
        label: text("frequencies", frequency),
      })),
      display: "segmented",
    }),
    required: true,
  },
  {
    id: "minute",
    label: text("minute"),
    hint: text("minute_hint"),
    type: new DefaultDataTypes.NumberType({ min: 0, max: MINUTE_MAX, step: 1 }),
    required: true,
    visibleWhen: { field: "frequency", in: ["hourly"] },
  },
  {
    id: "weekday",
    label: text("weekday"),
    type: new DefaultDataTypes.SelectType({
      items: WEEKDAYS.map((weekday) => ({
        value: weekday,
        label: weekdayKey(weekday),
      })),
    }),
    required: true,
    visibleWhen: { field: "frequency", in: ["weekly"] },
  },
  {
    id: "time",
    label: text("time"),
    hint: text("time_hint"),
    type: new DefaultDataTypes.StringType({ placeholder: "09:00" }),
    required: true,
    visibleWhen: { field: "frequency", in: ["daily", "weekly"] },
  },
  {
    id: "timeZone",
    label: text("time_zone"),
    hint: text("time_zone_hint"),
    type: new DefaultDataTypes.StringType(),
    readonly: true,
    showEmptyOnCreate: true,
    visibleWhen: { field: "frequency", in: SCHEDULED },
  },
];

/** The form a new saved prompt is written in, its zone read from the member. */
export const CREATE_PROMPT_FORM = Form({
  fields: PROMPT_FIELDS,
  fetchUrl: PAGE_ROUTES.PROMPT_DRAFT,
  submitUrl: PAGE_ROUTES.PROMPT_ROWS,
  submitUrlMethod: HttpMethod.post,
  submitLabel: text("create"),
  successMessage: text("created"),
  kind: "create",
});

/** The form a saved prompt is edited in, opened on its row. */
export const EDIT_PROMPT_FORM = Form({
  fields: PROMPT_FIELDS,
  fetchUrl: PAGE_ROUTES.PROMPT_ROW,
  submitUrl: PAGE_ROUTES.PROMPT_ROW,
  submitUrlMethod: HttpMethod.put,
  successMessage: text("saved"),
  kind: "record",
});
