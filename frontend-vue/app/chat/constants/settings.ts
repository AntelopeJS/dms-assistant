import type { AppSettings } from "../types/settings";
import { FALLBACK_PROVIDER_STATUSES } from "../utils/providers";

const DEFAULT_REQUEST_TIMEOUT_MINUTES = 5;

export const DEFAULT_SETTINGS: AppSettings = {
	provider: "claude",
	defaultModes: { claude: "auto", codex: "normal", acp: "normal" },
	thinking: "medium",
	generationMode: "safe",
	allowLocalSkills: false,
	notifyRequests: true,
	requestTimeoutMinutes: DEFAULT_REQUEST_TIMEOUT_MINUTES,
	builderAvailable: false,
	providers: FALLBACK_PROVIDER_STATUSES,
};
