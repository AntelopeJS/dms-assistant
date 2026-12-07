import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types";
import type {
  FieldGroup,
  FormField,
  FormSection,
} from "@antelopejs/interface-dms/base/form-types";
import type { AccessSubscription } from "../../constants/production";
import {
  PROVIDER_OPTIONS,
  REQUEST_TIMEOUT_OPTIONS,
  RETENTION_OPTIONS,
  settingsText,
  THINKING_OPTIONS,
} from "./options";

const NEXT_TURN_HINT = settingsText("hints", "next_turn");
const NEXT_MESSAGE_HINT = settingsText("hints", "next_message");

function switchType(field: string) {
  return new DefaultDataTypes.BooleanType({
    label: settingsText(field, "label"),
    description: settingsText(field, "description"),
  });
}

const PROVIDER_FIELD: FormField = {
  id: "provider",
  label: settingsText("provider", "label"),
  description: settingsText("provider", "description"),
  hint: NEXT_TURN_HINT,
  type: new DefaultDataTypes.SelectType({
    display: "cards",
    items: PROVIDER_OPTIONS,
  }),
  required: true,
};

const MODEL_FIELD: FormField = {
  id: "claudeModel",
  label: settingsText("claude_model", "label"),
  description: settingsText("claude_model", "description"),
  hint: NEXT_MESSAGE_HINT,
  type: new DefaultDataTypes.StringType({
    placeholder: "claude-opus-5-5",
  }),
  required: true,
};

const CODEX_ONLY = { field: "provider", in: ["codex"] } as const;

const CODEX_MODEL_FIELD: FormField = {
  id: "codexModel",
  label: settingsText("codex_model", "label"),
  description: settingsText("codex_model", "description"),
  hint: NEXT_MESSAGE_HINT,
  type: new DefaultDataTypes.SelectType({
    items: [],
    placeholder: settingsText("codex_model", "placeholder"),
  }),
  visibleWhen: CODEX_ONLY,
};

const CODEX_EFFORT_FIELD: FormField = {
  id: "codexEffort",
  label: settingsText("codex_effort", "label"),
  description: settingsText("codex_effort", "description"),
  hint: NEXT_MESSAGE_HINT,
  type: new DefaultDataTypes.SelectType({
    items: [],
    placeholder: settingsText("codex_effort", "placeholder"),
  }),
  visibleWhen: CODEX_ONLY,
};

const THINKING_FIELD: FormField = {
  id: "thinking",
  label: settingsText("thinking", "label"),
  description: settingsText("thinking", "description"),
  hint: NEXT_MESSAGE_HINT,
  type: new DefaultDataTypes.SelectType({
    display: "segmented",
    items: THINKING_OPTIONS,
  }),
  required: true,
};

const UNANSWERED_GROUP: FieldGroup = {
  id: "unanswered",
  label: settingsText("unanswered", "label"),
  description: settingsText("unanswered", "description"),
  orientation: "vertical",
  fields: [
    {
      id: "requestTimeoutMinutes",
      label: settingsText("request_timeout", "label"),
      type: new DefaultDataTypes.SelectType({
        items: REQUEST_TIMEOUT_OPTIONS,
      }),
      required: true,
    },
    { id: "notifyRequests", type: switchType("notify_requests") },
  ],
};

/** The agent's settings. */
const AI_SECTION: FormSection = {
  id: "ai",
  label: settingsText("sections", "ai", "label"),
  description: settingsText("sections", "ai", "description"),
  icon: "i-ph-sparkle",
  fields: [
    PROVIDER_FIELD,
    MODEL_FIELD,
    CODEX_MODEL_FIELD,
    CODEX_EFFORT_FIELD,
    THINKING_FIELD,
    UNANSWERED_GROUP,
  ],
};

const RETENTION_FIELD: FormField = {
  id: "checkpointRetentionDays",
  label: settingsText("checkpoint_retention", "label"),
  description: settingsText("checkpoint_retention", "description"),
  type: new DefaultDataTypes.SelectType({ items: RETENTION_OPTIONS }),
  required: true,
};

/** The Builder's settings, which apply in development only. */
export const BUILDER_SECTION: FormSection = {
  id: "builder",
  label: settingsText("sections", "builder", "label"),
  description: settingsText("sections", "builder", "description"),
  icon: "i-ph-hammer",
  fields: [RETENTION_FIELD],
};

/**
 * The agent's section as `subscription` shows it: the agent is the project's
 * to choose only under a server subscription, and the machine's own in
 * development, so a member's subscription leaves no agent to pick.
 */
export function agentSection(subscription: AccessSubscription): FormSection {
  if (subscription !== "member") return AI_SECTION;
  return {
    ...AI_SECTION,
    fields: AI_SECTION.fields.filter(
      (entry) => !("id" in entry) || entry.id !== "provider",
    ),
  };
}

/**
 * Every section of the settings forms: the agent, then the Builder. The guard
 * rails are not here: a form's save cannot send the assistant UI's header,
 * which `PUT /ai/settings` requires to write them (see the Guard rails card).
 */
export const SETTINGS_SECTIONS: FormSection[] = [AI_SECTION, BUILDER_SECTION];
