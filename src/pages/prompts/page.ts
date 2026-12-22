import { TableView } from "@antelopejs/interface-dms/base";
import { CustomComponent } from "@antelopejs/interface-dms/base/custom";
import { DefaultLayout } from "@antelopejs/interface-dms/base/layouts";
import {
  Category,
  PageController,
  pagesCategory,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import { assistantPermission } from "../../assistant/permission";
import { I18N_SECTIONS } from "../../constants/i18n";
import {
  ASSISTANT_CATEGORY_ID,
  ASSISTANT_CATEGORY_ORDER,
  PAGE_IDS,
  PAGE_LINKS,
  PAGE_ORDER,
  PAGE_ROUTES,
  PROMPTS_PAGE_QUERIES,
} from "../../constants/pages";
import { i18nKey } from "../../vocabulary";
import { blockMeta, customBlockMeta } from "../meta";
import { PROMPT_COLUMNS } from "./columns";
import { CREATE_PROMPT_FORM, EDIT_PROMPT_FORM } from "./form";
export { AIPromptsPageController } from "./routes";

const ICON = "i-ph-bookmark-simple";
const ASSISTANT_ICON = "i-ph-sparkle";
const FORM_SIZE = "2xl";

function text(...segments: string[]): string {
  return i18nKey(I18N_SECTIONS.PROMPTS, ...segments);
}

/** This page, asked through its query to hand a row's prompt to the chat. */
function pageWith(query: string, value: string): string {
  return `${PAGE_LINKS.PROMPTS}?${query}=${value}`;
}

/**
 * The Assistant menu entry, among the dashboard's pages rather than the
 * module's: whoever holds the assistant permission in their tenant opens it,
 * and nobody else sees it.
 */
export const assistantCategory = Category(ASSISTANT_CATEGORY_ID, {
  displayName: i18nKey(I18N_SECTIONS.PAGES, ASSISTANT_CATEGORY_ID, "title"),
  description: i18nKey(
    I18N_SECTIONS.PAGES,
    ASSISTANT_CATEGORY_ID,
    "description",
  ),
  icon: ASSISTANT_ICON,
  order: ASSISTANT_CATEGORY_ORDER,
  category: pagesCategory,
  permission: assistantPermission(),
});

/**
 * Assistant › Prompts, `/assistant/prompts` — the member's saved prompts: write, edit and delete them, run
 * one in a new Analyst conversation or put it in the composer, and schedule
 * it (hourly, daily or weekly) with Pause and Resume. Rows and forms come
 * from `/ai/prompts-page`, the rest from `/ai/prompts`. Run, Use as draft and
 * a notification's link reach the chat panel through the page's query
 * (`?run=`, `?draft=`, `?conversation=`), which the launcher block reads.
 * The page and its blocks are guarded by the assistant permission alone
 * (`noComponentPermissions`): a role that may chat opens all of it, and its
 * data routes check that permission again.
 */
@RegisterPage()
export class AIPromptsPage extends PageController(
  PAGE_IDS.PROMPTS,
  {
    displayName: i18nKey(I18N_SECTIONS.PAGES, PAGE_IDS.PROMPTS, "title"),
    description: i18nKey(I18N_SECTIONS.PAGES, PAGE_IDS.PROMPTS, "description"),
    icon: ICON,
    order: PAGE_ORDER.PROMPTS,
    category: assistantCategory,
    permission: assistantPermission(),
    noComponentPermissions: true,
  },
  DefaultLayout(),
) {
  /** Hands the prompt or the conversation the query names to the chat panel. */
  static launcher = CustomComponent("DmsAssistantPromptLauncher").meta(
    customBlockMeta("prompts.launcher", "i-ph-chat-circle-text", {
      level: "molecule",
      madeOf: ["status", "button"],
    }),
  );

  static prompts = TableView.fromSource({
    fetchUrl: PAGE_ROUTES.PROMPT_ROWS,
    capabilities: { search: true },
    columns: PROMPT_COLUMNS,
    searchPlaceholder: text("search"),
    labelKey: "name",
    defaultSort: { field: "name" },
    customButtons: [
      {
        id: "new",
        label: text("new"),
        icon: "i-ph-plus",
        color: "primary",
        target: {
          type: "modal",
          size: FORM_SIZE,
          component: CREATE_PROMPT_FORM,
          title: text("form", "new_title"),
        },
      },
    ],
    rowActions: {
      menuLabel: text("actions", "menu"),
      custom: [
        {
          id: "run",
          label: text("actions", "run"),
          icon: "i-ph-play",
          isVisible: true,
          target: {
            type: "page",
            url: pageWith(PROMPTS_PAGE_QUERIES.RUN, "{{row._id}}"),
          },
        },
        {
          id: "draft",
          label: text("actions", "draft"),
          icon: "i-ph-note-pencil",
          target: {
            type: "page",
            url: pageWith(PROMPTS_PAGE_QUERIES.DRAFT, "{{row._id}}"),
          },
        },
        {
          id: "edit",
          label: text("actions", "edit"),
          icon: "i-ph-pencil-simple",
          isDefault: true,
          target: {
            type: "modal",
            size: FORM_SIZE,
            component: EDIT_PROMPT_FORM,
            title: text("form", "edit_title"),
          },
        },
        {
          id: "last-run",
          label: text("actions", "last_run"),
          icon: "i-ph-chat-circle-text",
          rule: { field: "lastRunConversationId", notEquals: null },
          target: {
            type: "page",
            url: pageWith(
              PROMPTS_PAGE_QUERIES.CONVERSATION,
              "{{row.lastRunConversationId}}",
            ),
          },
        },
        {
          id: "pause",
          label: text("actions", "pause"),
          icon: "i-ph-pause",
          rule: { field: "state", equals: "active" },
          target: {
            type: "api",
            url: PAGE_ROUTES.PROMPT_PAUSE,
            method: "POST",
            successMessage: text("actions", "paused"),
          },
        },
        {
          id: "resume",
          label: text("actions", "resume"),
          icon: "i-ph-play-circle",
          rule: { field: "state", equals: "paused" },
          target: {
            type: "api",
            url: PAGE_ROUTES.PROMPT_RESUME,
            method: "POST",
            successMessage: text("actions", "resumed"),
          },
        },
        {
          id: "delete",
          label: text("actions", "delete"),
          icon: "i-ph-trash",
          color: "error",
          confirm: {
            title: text("delete", "title"),
            description: text("delete", "description"),
            icon: "i-ph-trash",
            color: "error",
            confirmLabel: text("delete", "confirm"),
          },
          target: {
            type: "api",
            url: PAGE_ROUTES.PROMPT_DELETE,
            method: "DELETE",
            successMessage: text("delete", "done"),
          },
        },
      ],
    },
    footer: { countLabel: text("count") },
    emptyStates: {
      firstRun: {
        title: text("empty", "title"),
        description: text("empty", "description"),
        icon: ICON,
      },
      error: {
        title: text("error", "title"),
        description: text("error", "description"),
        icon: "i-ph-warning-circle",
      },
    },
  }).meta(blockMeta("prompts.table", ICON));
}
