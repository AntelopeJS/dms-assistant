import { Controller, Get, HTTPResult } from "@antelopejs/interface-api";
import { AuthOwnerOnly, AuthRawUser } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import type { BannerContent } from "@antelopejs/interface-dms/base";
import { I18N_SECTIONS } from "../constants/i18n";
import { ROUTE_PREFIX } from "../constants/module";
import type { AssistantStatus } from "../types";
import { i18nKey } from "../vocabulary";
import { bannerAnswer } from "./banner";
import { readStatus } from "./status";

const NO_STORE = { "Cache-Control": "no-store" };

function text(...segments: string[]): string {
  return i18nKey(I18N_SECTIONS.SETTINGS, "connection", ...segments);
}

/**
 * Whether the server holds the credential of the agent the project's config
 * names, in production under a server subscription; nothing to say anywhere
 * else, where members bring their own or the machine's is the developer's.
 */
function machineCredentialBanner(
  status: AssistantStatus,
): BannerContent | null {
  if (status.access?.production !== true) return null;
  if (status.access.subscription !== "server") return null;
  const params = { agent: status.provider ?? "" };
  return status.access.configured
    ? {
        tone: "success",
        size: "sm",
        icon: "i-ph-key",
        title: { key: text("configured", "title"), params },
        description: text("configured", "description"),
      }
    : {
        tone: "error",
        size: "sm",
        icon: "i-ph-key",
        title: { key: text("missing", "title"), params },
        description: text("missing", "description"),
      };
}

/**
 * Settings' Connection: whether the server's own agent credential is there,
 * for a project whose assistant runs on the server's subscription.
 */
@AuthOwnerOnly()
export class AIConnectionController extends Controller(ROUTE_PREFIX) {
  @Get("/connection/banner")
  async banner(@AuthRawUser() user: User): Promise<HTTPResult> {
    const content = machineCredentialBanner(await readStatus(user));
    return HTTPResult.withHeaders(bannerAnswer(content), NO_STORE);
  }
}
