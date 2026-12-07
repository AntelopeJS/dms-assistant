import type { AccessSubscription } from "../constants/production";

/** How the sidecar says it runs: where, on whose subscription, and whether an agent can answer. */
export type AssistantAccessStatus = {
  production: boolean;
  subscription: AccessSubscription;
  configured: boolean;
};

/** What `GET /ai/status` answers: the sidecar's status and its process state. */
export type AssistantStatus = {
  status: string;
  provider?: string;
  builderAvailable?: boolean;
  mode?: string;
  generationMode?: string;
  workingConversations?: number;
  pendingApprovals?: number;
  pendingQuestions?: number;
  port?: number;
  version?: string;
  lastError?: string;
  access?: AssistantAccessStatus;
  isRunning: boolean;
  hasGivenUp: boolean;
  disabled: boolean;
};
