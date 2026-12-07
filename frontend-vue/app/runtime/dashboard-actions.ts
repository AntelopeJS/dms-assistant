import { type Ref, readonly, ref } from "vue";
import * as z from "zod/mini";
import { SERVER_EVENT_TYPES } from "../chat/constants/protocol";
import type { ChatTransport } from "./chat-transport";

const AnalystActionsSchema = z.object({ canAct: z.boolean() });
const DataChangedSchema = z.object({ page: z.string() });

/** Whether the signed-in user's Analyst may propose dashboard actions, as the sidecar last said. */
export interface AnalystActions {
	canAct: Readonly<Ref<boolean>>;
	stop: () => void;
}

/**
 * Follows what the sidecar says of the user's dashboard actions: whether the
 * DMS serves them, false until it says.
 */
export function followAnalystActions(chat: ChatTransport): AnalystActions {
	const canAct = ref(false);
	const stop = chat.onMessage((msg) => {
		if (msg.type !== SERVER_EVENT_TYPES.ANALYST_ACTIONS) return;
		const event = AnalystActionsSchema.safeParse(msg);
		if (event.success) canAct.value = event.data.canAct;
	});
	return { canAct: readonly(canAct), stop };
}

export interface DashboardRefreshOptions {
	chat: ChatTransport;
	/** The path of the page the dashboard shows. */
	currentPath: () => string;
	/** Has every data block of the page shown read its data again. */
	refreshPage: () => Promise<void>;
}

/**
 * Once a dashboard action the user confirmed ran, has the page that shows its
 * table read its data again when the dashboard shows that page, so a table
 * that does not follow realtime changes shows the change too.
 */
export function installDashboardRefresh(
	options: DashboardRefreshOptions,
): () => void {
	return options.chat.onMessage((msg) => {
		if (msg.type !== SERVER_EVENT_TYPES.DASHBOARD_DATA_CHANGED) return;
		const event = DataChangedSchema.safeParse(msg);
		if (event.success && event.data.page === options.currentPath()) {
			void options.refreshPage();
		}
	});
}
