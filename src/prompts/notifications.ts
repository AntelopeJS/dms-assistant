import { Logging } from "@antelopejs/interface-core/logging";
import {
  Notification,
  NotificationCategory,
  NotificationSubject,
  type NotificationTone,
} from "@antelopejs/interface-dms/notifications";
import {
  NOTIFICATION_CATEGORY_ID,
  NOTIFICATION_ICON,
  NOTIFICATION_KEY_PREFIX,
  NOTIFICATION_SUBJECT_ID,
  PROMPTS_LOG_PREFIX,
  PROMPTS_PAGE_CONVERSATION_QUERY,
  PROMPTS_PAGE_LINK,
} from "../constants/prompts";
import { I18N_PREFIX } from "../constants/i18n";

const SECTION = "notifications";
/** Category and subject labels: the settings screen reads them without the `$` sentinel. */
const LABEL_PREFIX = I18N_PREFIX.slice(1);

function labelKey(...segments: string[]): string {
  return [LABEL_PREFIX, SECTION, ...segments].join(".");
}

function messageKey(...segments: string[]): string {
  return [I18N_PREFIX, SECTION, ...segments].join(".");
}

export const assistantNotificationCategory = NotificationCategory(
  NOTIFICATION_CATEGORY_ID,
  {
    labelKey: labelKey("category", "label"),
    descriptionKey: labelKey("category", "description"),
    icon: "i-ph-sparkle",
  },
);

export const scheduledPromptSubject = NotificationSubject(
  NOTIFICATION_SUBJECT_ID,
  {
    category: assistantNotificationCategory,
    labelKey: labelKey("scheduled_prompt", "label"),
    descriptionKey: labelKey("scheduled_prompt", "description"),
    togglePermission: "allowed",
    email: false,
  },
);

/** What a notification about a schedule says. */
export type ScheduleNotice =
  | { kind: "completed"; conversationId?: string }
  | { kind: "failed"; conversationId?: string }
  | { kind: "paused"; reason: "permission_lost" | "member_removed" };

/** Whom a notice goes to, about which prompt, and which occurrence it is about. */
export interface NoticeTarget {
  creatorId: string;
  tenantId: string;
  promptId: string;
  promptName: string;
  /** The occurrence the run or the pause was for: with the prompt, the notice's identity. */
  scheduledFor: Date;
}

const TONES: Readonly<Record<ScheduleNotice["kind"], NotificationTone>> = {
  completed: "success",
  failed: "error",
  paused: "warning",
};

function messageOf(notice: ScheduleNotice): string {
  return notice.kind === "paused"
    ? `paused_${notice.reason}`
    : `run_${notice.kind}`;
}

function linkOf(notice: ScheduleNotice): string {
  if (notice.kind === "paused" || notice.conversationId === undefined) {
    return PROMPTS_PAGE_LINK;
  }
  const query = new URLSearchParams({
    [PROMPTS_PAGE_CONVERSATION_QUERY]: notice.conversationId,
  });
  return `${PROMPTS_PAGE_LINK}?${query.toString()}`;
}

/** The key that makes a retried notice of one kind about one occurrence land once. */
export function noticeKey(
  target: NoticeTarget,
  notice: ScheduleNotice,
): string {
  return [
    NOTIFICATION_KEY_PREFIX,
    target.promptId,
    notice.kind,
    target.scheduledFor.toISOString(),
  ].join(":");
}

/**
 * Tells the prompt's creator, and only them, how a scheduled run ended or why
 * its schedule was paused. A failed send is logged: it never fails the run.
 */
export async function notifyCreator(
  target: NoticeTarget,
  notice: ScheduleNotice,
): Promise<void> {
  const message = messageOf(notice);
  try {
    await Notification()
      .icon(NOTIFICATION_ICON)
      .title(messageKey(message, "title"))
      .description(messageKey(message, "description"))
      .params({ name: target.promptName })
      .subject(scheduledPromptSubject)
      .tone(TONES[notice.kind])
      .linkTo(linkOf(notice))
      .build()
      .toUser(target.creatorId, {
        tenantId: target.tenantId,
        idempotencyKey: noticeKey(target, notice),
      });
  } catch (error) {
    Logging.Warn(`${PROMPTS_LOG_PREFIX} could not notify the creator:`, error);
  }
}
