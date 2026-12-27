import { type Ref, ref } from "vue";
import { z } from "zod";
import { MESSAGE_ROLES } from "../constants/conversation";
import { RUN_ERROR_CODES, SERVER_EVENT_TYPES } from "../constants/protocol";
import type { ConversationMessage } from "../types/conversation";
import { parseEvent, type WireEnvelope } from "../utils/wire-envelope";

const CONVERSATION_CLOSED_SCHEMA = z.object({ message: z.string().optional() });
const CONVERSATION_REFUSED_SCHEMA = z.object({
	code: z.literal(RUN_ERROR_CODES.CONVERSATION_REFUSED),
	error: z.string(),
});

export interface ClosedConversationDeps {
	activeId: Readonly<Ref<string>>;
	messages: Readonly<Ref<ConversationMessage[]>>;
	onMessage: (handler: (envelope: WireEnvelope) => void) => () => void;
	newConversation: () => void;
	setDraft: (text: string) => void;
}

/**
 * Leaves the open conversation for a new one when the server closes it, or
 * refuses it because it belongs to someone else, such as the person who signed
 * in to this browser before. A refused message goes back to the composer.
 * `closedNotice` holds the server's reason until the next switch.
 */
export function useClosedConversation(deps: ClosedConversationDeps) {
	const closedNotice = ref<string | null>(null);

	function leaveClosed(envelope: WireEnvelope): void {
		if (envelope.type !== SERVER_EVENT_TYPES.CONVERSATION_CLOSED) return;
		if (envelope.conversationId !== deps.activeId.value) return;
		deps.newConversation();
		closedNotice.value =
			parseEvent(CONVERSATION_CLOSED_SCHEMA, envelope)?.message ?? null;
	}

	function leaveRefused(envelope: WireEnvelope): void {
		if (envelope.type !== SERVER_EVENT_TYPES.RUN_ERROR) return;
		if (envelope.conversationId !== deps.activeId.value) return;
		const refusal = parseEvent(CONVERSATION_REFUSED_SCHEMA, envelope);
		if (refusal === null) return;
		const beforeError = deps.messages.value.at(-2);
		deps.newConversation();
		closedNotice.value = refusal.error;
		if (beforeError?.role === MESSAGE_ROLES.USER)
			deps.setDraft(beforeError.content);
	}

	deps.onMessage(leaveClosed);
	deps.onMessage(leaveRefused);

	return { closedNotice };
}
