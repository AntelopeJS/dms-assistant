import type { AiReadMode } from "@antelopejs/interface-dms/ai";
import type { AccessSubscription } from "../constants/production";

/** What `GET /ai/access` answers: what the signed-in user's assistant may do, and on whose subscription. */
export type AssistantAccess = {
  /** What the assistant may read of the DMS: nothing, the structure of its data, or the data. */
  read: AiReadMode;
  /** Whether it may act on the user's behalf. */
  act: boolean;
  subscription: AccessSubscription;
  /** The agent the chat shows: the member's linked one under member subscriptions, the configured or selected one otherwise. */
  provider?: string;
  /** Whether the user's turns have an agent subscription to run on. */
  linked: boolean;
  /** Whether an agent can answer at all. */
  configured: boolean;
  production: boolean;
  isOwner: boolean;
  /** Where a member links their agent subscription. */
  myAgentsPath: string;
};
