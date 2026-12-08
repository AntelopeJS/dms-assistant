import { readonly, type Ref, shallowRef, watch } from "vue";
import * as z from "zod/mini";
import {
	RUN_ERROR_CODES,
	SERVER_EVENT_TYPES,
} from "../chat/constants/protocol";
import type { AssistantAccess } from "../chat/utils/access";
import type { ChatTransport } from "./chat-transport";

const RunErrorSchema = z.object({ code: z.optional(z.string()) });

/** The signed-in user's assistant access, as the DMS last said. */
export interface AssistantAccessFollow {
	/** `null` until the DMS answers, and while it answers nothing the chat can read. */
	access: Readonly<Ref<AssistantAccess | null>>;
	/** Reads the access again now; a failed or unreadable answer keeps the last one. */
	refresh: () => Promise<void>;
	stop: () => void;
}

export interface AssistantAccessOptions {
	/** The backend's `GET /ai/access`: `null` when the answer is not an access. */
	read: () => Promise<AssistantAccess | null>;
	chat: ChatTransport;
	isPanelOpen: Readonly<Ref<boolean>>;
}

/**
 * Follows the access the DMS reports: read when the panel opens, and again
 * when a turn ends because the member's subscription is not linked (the
 * member may have linked it since). An answer that a later read overtook is
 * dropped.
 */
export function followAssistantAccess(
	options: AssistantAccessOptions,
): AssistantAccessFollow {
	const access = shallowRef<AssistantAccess | null>(null);
	let latestRead = 0;
	const refresh = async (): Promise<void> => {
		latestRead += 1;
		const mine = latestRead;
		try {
			const next = await options.read();
			if (mine === latestRead && next !== null) access.value = next;
		} catch {
			return;
		}
	};
	const stopWatching = watch(
		options.isPanelOpen,
		(isOpen) => {
			if (isOpen) void refresh();
		},
		{ immediate: true },
	);
	const stopListening = options.chat.onMessage((msg) => {
		if (msg.type !== SERVER_EVENT_TYPES.RUN_ERROR) return;
		const event = RunErrorSchema.safeParse(msg);
		if (
			event.success &&
			event.data.code === RUN_ERROR_CODES.SUBSCRIPTION_NOT_LINKED
		)
			void refresh();
	});
	return {
		access: readonly(access),
		refresh,
		stop: () => {
			stopWatching();
			stopListening();
		},
	};
}
