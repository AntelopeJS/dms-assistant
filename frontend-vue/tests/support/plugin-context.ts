import { vi } from "vitest";
import { computed, createApp } from "vue";
import { createI18n } from "vue-i18n";
import type { DmsAppContext } from "#dms/frontend-module";

/** The context the renderer hands a plugin, with no hook that ever fires. */
export function pluginContext(): DmsAppContext {
	return {
		provide: vi.fn(),
		vueApp: createApp({}),
		$i18n: Object.assign(
			createI18n({ legacy: false, locale: "en-GB", messages: {} }).global,
			{ locales: computed(() => []), setLocale: async () => {} },
		),
		hook: vi.fn(),
		runWithContext: <T>(callback: () => T) => callback(),
	};
}
