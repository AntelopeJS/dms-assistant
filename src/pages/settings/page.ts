import {
  Banner,
  ChartCard,
  ChartColumn,
  Form,
  KeyValueList,
  Section,
} from "@antelopejs/interface-dms/base";
import { CustomComponent } from "@antelopejs/interface-dms/base/custom";
import { FormPageLayout } from "@antelopejs/interface-dms/base/layouts";
import type { FormSection } from "@antelopejs/interface-dms/base/form-types";
import { PageController, RegisterPage } from "@antelopejs/interface-dms/page";
import { PAGE_IDS, PAGE_ORDER, PAGE_ROUTES } from "../../constants/pages";
import {
  blockMeta,
  blockText,
  customBlockMeta,
  DAY_AXIS,
  pageMenu,
} from "../meta";
import { pagesEnvironment } from "../environment";
import { applySidecarSettings } from "./availability";
import { agentSection, BUILDER_SECTION } from "./sections";

const CONNECTION_PATH = "settings.connection";
const USAGE_PATH = "settings.usage";
const USAGE_SUMMARY_ROWS = 3;

const { development, subscription } = pagesEnvironment();
const isConnectionShown = development || subscription === "server";

function settingsForm(sections: FormSection[], path: string, icon: string) {
  return Form({
    fetchUrl: PAGE_ROUTES.SETTINGS,
    submitUrl: PAGE_ROUTES.SETTINGS,
    saveMode: "instant",
    sectionNav: "none",
    sections,
  })
    .meta(blockMeta(path, icon))
    .onFilter(applySidecarSettings);
}

/**
 * AI Settings, the module's landing page, top to bottom: what needs the owner
 * (the assistant offline with Restart, a failed turn, requests waiting), the
 * agent's settings in a form saving each change on its own to `/ai/settings`,
 * where the assistant's agent comes from (the server's credential, the ChatGPT
 * account Codex runs on), then in development the guard rails in a card of the
 * assistant's own (a form's save cannot send the header `/ai/settings` requires
 * to change them) and the Builder's form, and the tokens the conversations
 * used. In production the agent's settings are the project's config, shown and
 * not edited, and a member's own subscription needs no connection to show.
 */
@RegisterPage()
export class AISettingsPage extends PageController(
  PAGE_IDS.SETTINGS,
  pageMenu(PAGE_IDS.SETTINGS, "i-ph-gear-six", PAGE_ORDER.SETTINGS),
  FormPageLayout(),
) {
  static attention = Banner({ fetchUrl: PAGE_ROUTES.STATUS_BANNER }).meta(
    blockMeta("settings.status_banner", "i-ph-bell-ringing"),
  );

  static connect = development
    ? CustomComponent("DmsAssistantConnectAssistant").meta(
        customBlockMeta("settings.connect", "i-ph-plugs", {
          level: "organism",
          madeOf: ["card", "button", "input"],
        }),
      )
    : undefined;

  static settings = settingsForm(
    [agentSection(subscription)],
    "settings.form",
    "i-ph-sliders",
  );

  static connection = isConnectionShown
    ? Section({
        title: blockText(CONNECTION_PATH, "title"),
        description: blockText(CONNECTION_PATH, "caption"),
        card: false,
      })
        .meta(blockMeta(CONNECTION_PATH, "i-ph-plugs-connected"))
        .child(
          "machine",
          Banner({ fetchUrl: PAGE_ROUTES.CONNECTION_BANNER }).meta(
            blockMeta("settings.machine_credential", "i-ph-key"),
          ),
        )
        .child(
          "chatgpt",
          Banner({ fetchUrl: PAGE_ROUTES.CODEX_ACCOUNT_BANNER }).meta(
            blockMeta("settings.chatgpt", "i-ph-open-ai-logo"),
          ),
        )
    : undefined;

  static guardRails = development
    ? CustomComponent("DmsAssistantGuardRails").meta(
        customBlockMeta("settings.guard_rails", "i-ph-shield-check", {
          level: "organism",
          madeOf: ["card", "input"],
        }),
      )
    : undefined;

  static builder = development
    ? settingsForm([BUILDER_SECTION], "settings.builder_form", "i-ph-hammer")
    : undefined;

  static usage = Section({
    title: blockText(USAGE_PATH, "title"),
    description: blockText(USAGE_PATH, "caption"),
    card: false,
  })
    .meta(blockMeta(USAGE_PATH, "i-ph-chart-bar"))
    .child(
      "tokens",
      ChartCard({
        title: blockText("settings.usage_chart", "title"),
        description: blockText("settings.usage_chart", "caption"),
        icon: "i-ph-chart-bar",
        fetchUrl: PAGE_ROUTES.USAGE,
        valueFormat: "compact",
        showDelta: false,
        chart: ChartColumn({ xaxisType: "datetime", xAxis: DAY_AXIS }).meta(
          blockMeta("settings.usage_chart_series", "i-ph-chart-bar"),
        ),
      }).meta(blockMeta("settings.usage_chart", "i-ph-chart-bar")),
    )
    .child(
      "summary",
      KeyValueList({
        title: blockText("settings.usage_summary", "title"),
        fetchUrl: PAGE_ROUTES.USAGE_SUMMARY,
        skeletonCount: USAGE_SUMMARY_ROWS,
      }).meta(blockMeta("settings.usage_summary", "i-ph-list-numbers")),
    );
}
