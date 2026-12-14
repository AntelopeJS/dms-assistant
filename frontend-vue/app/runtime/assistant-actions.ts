import type { OnboardingRef } from "../onboarding/runtime";
import type {
	AssistantSessionRef,
	ConversationStartMode,
} from "./assistant-session";

/**
 * The assistant as another module's layer may use it, without depending on dms-assistant: injected under
 * {@link ASSISTANT_ACTIONS_KEY} with a `null` default, which is what a project without dms-assistant
 * answers.
 */
export interface PublicAssistantActions {
	/** The assistant runs in this tab, so a button that starts a conversation can be offered. Reactive. */
	readonly isAvailable: boolean;
	/**
	 * Opens the assistant panel on a new conversation with `prompt` in the composer, unsent. With
	 * `mode`, the conversation is set to it first: `plan` makes the agent end with a plan to approve;
	 * a conversation in Analyst, which has no approval modes, ignores it.
	 * With `send`, the prompt is sent as the first message once the stream is up, and the composer
	 * stays empty.
	 */
	startConversation: (
		prompt: string,
		options?: { mode?: ConversationStartMode; send?: boolean },
	) => void;
}

/**
 * The global key of {@link PublicAssistantActions}: `Symbol.for` resolves to the same symbol in
 * every layer, so another module's layer injects it without importing dms-assistant.
 */
export const ASSISTANT_ACTIONS_KEY = Symbol.for(
	"dms-assistant:assistant-actions",
);

/**
 * The public actions over the tab's assistant session and connect controller, which may not run
 * yet, or ever. A tab that runs the Builder (an owner in development) is available only while a
 * sign-in works, since a conversation it starts needs one; an Analyst tab has no controller and is
 * available as soon as its session runs.
 */
export function publicAssistantActions(
	session: AssistantSessionRef,
	connect: OnboardingRef,
): PublicAssistantActions {
	return {
		get isAvailable() {
			const current = session.value;
			if (current === null) return false;
			return (
				!current.modes.includes("builder") ||
				connect.value?.works.value === true
			);
		},
		startConversation: (prompt, options) =>
			session.value?.startConversation(prompt, options?.mode, options?.send),
	};
}
