import { type Ref, ref } from "vue";
import { z } from "zod";
import { SERVER_EVENT_TYPES } from "../constants/protocol";
import { DEFAULT_SETTINGS } from "../constants/settings";
import type { AppSettings, DefaultModes } from "../types/settings";
import { parseProviderStatuses } from "../utils/providers";
import { parseEvent, type WireEnvelope } from "../utils/wire-envelope";
import {
	APPROVAL_MODE_SCHEMA,
	PROVIDER_NAME_SCHEMA,
	SCOPE_SCHEMA,
} from "../utils/wire-schemas";

export interface UseSettingsOptions {
	onMessage: (handler: (msg: WireEnvelope) => void) => () => void;
}

export interface UseSettingsResult {
	settings: Ref<AppSettings>;
	/** False until the sidecar's first settings arrive: `settings` holds defaults until then. */
	isLoaded: Ref<boolean>;
}

const SETTINGS_UPDATE_SCHEMA = z.object({
	settings: z
		.object({
			provider: PROVIDER_NAME_SCHEMA,
			defaultModes: z.object({
				claude: APPROVAL_MODE_SCHEMA,
				codex: APPROVAL_MODE_SCHEMA,
				acp: APPROVAL_MODE_SCHEMA.exclude(["plan"]).optional().catch(undefined),
			}),
			thinking: z.enum(["off", "low", "medium", "high"]),
			generationMode: SCOPE_SCHEMA,
			allowLocalSkills: z.boolean(),
			notifyRequests: z.boolean(),
			requestTimeoutMinutes: z.number(),
		})
		.partial()
		.optional(),
	builderAvailable: z.boolean().optional(),
	providers: z.unknown().optional(),
});

type SettingsUpdateEvent = z.infer<typeof SETTINGS_UPDATE_SCHEMA>;

/** The pushed settings over the defaults. */
function readSettings(event: SettingsUpdateEvent): AppSettings {
	const modes = event.settings?.defaultModes;
	const defaultModes: DefaultModes = {
		...DEFAULT_SETTINGS.defaultModes,
		...modes,
		acp: modes?.acp ?? DEFAULT_SETTINGS.defaultModes.acp,
	};
	return {
		...DEFAULT_SETTINGS,
		...event.settings,
		defaultModes,
		builderAvailable: event.builderAvailable ?? false,
		providers:
			event.providers === undefined
				? DEFAULT_SETTINGS.providers
				: parseProviderStatuses(event.providers),
	};
}

/** The sidecar's settings, as it pushes them; the Settings page edits them. */
export function useSettings(options: UseSettingsOptions): UseSettingsResult {
	const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
	const isLoaded = ref(false);

	options.onMessage((envelope) => {
		if (envelope.type !== SERVER_EVENT_TYPES.SETTINGS_UPDATE) return;
		const event = parseEvent(SETTINGS_UPDATE_SCHEMA, envelope);
		if (event === null) return;
		settings.value = readSettings(event);
		isLoaded.value = true;
	});

	return { settings, isLoaded };
}
