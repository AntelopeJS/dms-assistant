import { GetRuntimeInfo } from "@antelopejs/interface-core/runtime";
import type { ComponentFilterContext } from "@antelopejs/interface-dms/component";
import {
  PageController,
  pagesCategory,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { Form } from "@antelopejs/interface-dms/base/form-schema";
import {
  NavCardGrid,
  type NavCardGridProps,
} from "@antelopejs/interface-dms/base/nav-card-grid";

const ASSISTANT_PATH = "/modules/ai";
const ASSISTANT_COLUMNS = 3;

const ASSISTANT_PAGES = [
  {
    id: "settings",
    title: "$dms_assistant.pages.settings.title",
    description: "$dms_assistant.pages.settings.description",
    icon: "i-ph-gear-six",
  },
  {
    id: "changes",
    title: "$dms_assistant.pages.changes.title",
    description: "$dms_assistant.pages.changes.description",
    icon: "i-ph-git-diff",
  },
  {
    id: "activity",
    title: "$dms_assistant.pages.activity.title",
    description: "$dms_assistant.pages.activity.description",
    icon: "i-ph-clock-counter-clockwise",
  },
];

const ANALYST_ONLY_EMPTY = {
  title: "Ask the assistant about your data",
  description:
    "Open it from the header or with Ctrl+Shift+K. Its settings, changes and activity are the Builder's.",
};

/**
 * Whether the viewer may run the Builder, as the module decides it: an owner,
 * in development.
 */
async function mayRunBuilder(
  context: ComponentFilterContext,
): Promise<boolean> {
  if (context.user?.owner !== true) return false;
  const { dev } = await GetRuntimeInfo();
  return dev;
}

/**
 * The Assistant cards a viewer is shown: Settings, Changes and Activity serve
 * the Builder alone, so a viewer without it gets none of them.
 */
async function assistantCardsFor(
  options: NavCardGridProps,
  context: ComponentFilterContext,
): Promise<NavCardGridProps> {
  if (await mayRunBuilder(context)) return options;
  return { ...options, items: [], empty: ANALYST_ONLY_EMPTY };
}

@RegisterPage()
export class HomePage extends PageController("home", {
  displayName: "Home",
  icon: "i-ph-house",
  category: pagesCategory,
  order: 0,
  description: "Playground home page",
}) {
  static assistant = NavCardGrid({
    title: "$dms_assistant.module.title",
    description: "$dms_assistant.module.description",
    columns: ASSISTANT_COLUMNS,
    items: ASSISTANT_PAGES.map((page) => ({
      ...page,
      iconTone: "secondary",
      to: `${ASSISTANT_PATH}/${page.id}`,
    })),
  })
    .meta({
      name: "$dms_assistant.module.title",
      description: "$dms_assistant.module.description",
      icon: "i-ph-sparkle",
    })
    .onFilter((_permissions, options, _permissionId, context) =>
      assistantCardsFor(options, context),
    );

  static contactForm = Form({
    title: "Contact Us",
    description: "Send us a message and we will get back to you",
    fields: [
      {
        id: "name",
        label: "Name",
        type: new DefaultDataTypes.StringType({
          placeholder: "Your name",
          maxLength: 100,
        }),
        required: true,
      },
      {
        id: "email",
        label: "Email",
        type: new DefaultDataTypes.EmailType({
          placeholder: "you@example.com",
        }),
        required: true,
      },
      {
        id: "message",
        label: "Message",
        type: new DefaultDataTypes.StringType({
          placeholder: "Write your message...",
          textarea: true,
          rows: 5,
          maxLength: 1000,
        }),
        required: true,
      },
    ],
  });
}
