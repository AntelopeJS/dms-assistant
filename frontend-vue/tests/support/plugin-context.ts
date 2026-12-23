import { vi } from "vitest";
import { computed, createApp, ref } from "vue";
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

/** The site layout of a user who may open none of the modules it names. */
export function siteLayoutOf(moduleIds: readonly string[]) {
	const entries = moduleIds.map((id) => [id, { hasAccess: false }] as const);
	return { modules: ref(Object.fromEntries(entries)) };
}
