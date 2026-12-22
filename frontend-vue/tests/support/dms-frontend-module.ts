/**
 * The renderer's runtime (`#dms/frontend-module`), which only the generated application provides:
 * `vitest.config.ts` aliases the import to this module, so a suite that mounts code reading the
 * renderer runs on this stand-in without mocking the module. A suite that needs more of the
 * runtime mocks `#dms/frontend-module` itself, which takes the place of this module whole.
 * @packageDocumentation
 */
import { reactive, ref } from "vue";

/** A widget a module adds to the DMS's dock, by the fields the suites read. */
export interface RegisteredWidget {
	id: string;
}

/**
 * What the dashboard keeps under each `useDmsState` key the dock and the overlay layer read, as it
 * starts a page load. A suite checks that this module leaves them empty.
 */
function freshStates() {
	return {
		"dms-app-overlays": ref<string[]>([]),
		"dms-app-widgets": ref<RegisteredWidget[]>([]),
	};
}

type DmsStates = ReturnType<typeof freshStates>;

let states = freshStates();
const requested = new Set<keyof DmsStates>();

/** The state the dashboard keeps under `key`, each one starting as the default the onboarding passes the real `useDmsState`. */
export function useDmsState<Key extends keyof DmsStates>(
	key: Key,
): DmsStates[Key] {
	requested.add(key);
	return states[key];
}

/** The state the code under test asked the dashboard for under `key`, when it did. */
export function dmsStateOf<Key extends keyof DmsStates>(
	key: Key,
): DmsStates[Key] | undefined {
	return requested.has(key) ? states[key] : undefined;
}

/** Forgets every state, as a new page load does. */
export function resetDmsState(): void {
	states = freshStates();
	requested.clear();
}

/** Hands the plugin back, as the renderer does before it runs it. */
export function defineDmsPlugin<Plugin>(definition: Plugin): Plugin {
	return definition;
}

/** The dashboard's current route, whose path and query a suite sets before it mounts what reads it. */
export const hostRoute = reactive<{
	path: string;
	query: Record<string, string>;
}>({
	path: "/",
	query: {},
});

/** A location the code under test replaced the route with. */
export interface ReplacedRoute {
	path: string;
	query: Record<string, string>;
}

/** Every `replace` the code under test asked for, in order; each one becomes {@link hostRoute}. */
export const replacedRoutes: ReplacedRoute[] = [];

/** A router that goes nowhere but where `replace` sends {@link hostRoute}. */
export function useDmsRouter() {
	return {
		push: async () => undefined,
		replace: async (to: ReplacedRoute) => {
			replacedRoutes.push(to);
			hostRoute.path = to.path;
			hostRoute.query = to.query;
		},
		currentRoute: { value: hostRoute },
	};
}

/** The current route: {@link hostRoute}. */
export function useDmsRoute() {
	return hostRoute;
}
