import { onBeforeUnmount, type Ref, ref, watch } from "vue";
import type { StartConversationIntent } from "../../runtime/panel-intents";
import type { ChatApi } from "./useChangeSetActions";
import { useSavedPromptRun } from "./useSavedPromptRun";
import {
	type SavedPromptSummary,
	useSavedPrompts,
	type UseSavedPromptsResult,
} from "./useSavedPrompts";

const SAVED_NOTICE_MS = 4_000;

export interface ChatSavedPromptsDeps {
	activeId: Readonly<Ref<string>>;
	api: ChatApi | null;
	/** Whether the chat shows its empty state, which offers the saved prompts. */
	isEmpty: Readonly<Ref<boolean>>;
	startConversation: (intent: StartConversationIntent) => void;
}

export interface UseChatSavedPromptsResult {
	savedRun: ReturnType<typeof useSavedPromptRun>;
	savedPrompts: UseSavedPromptsResult;
	/** The message being saved as a prompt, while its form is open. */
	savingText: Ref<string | null>;
	/** The name of the prompt just saved, shown a moment. */
	savedNotice: Ref<string | null>;
	/** Runs a saved prompt in a new Analyst conversation. */
	runSavedPrompt: (prompt: SavedPromptSummary) => void;
	/** Puts a saved prompt in the composer of a new Analyst conversation. */
	draftSavedPrompt: (prompt: SavedPromptSummary) => void;
	/** Closes the form and shows the saved prompt's notice a moment. */
	onPromptSaved: (name: string) => void;
}

/**
 * The chat's saved prompts: the run a conversation was started from, the
 * member's prompts the empty chat offers, read each time it shows, the form
 * saving a message as a prompt and the notice once it is saved.
 */
export function useChatSavedPrompts(
	deps: ChatSavedPromptsDeps,
): UseChatSavedPromptsResult {
	const savedRun = useSavedPromptRun({ activeId: deps.activeId });
	const savedPrompts = useSavedPrompts(deps.api);
	const savingText = ref<string | null>(null);
	const savedNotice = ref<string | null>(null);
	let savedNoticeTimer: ReturnType<typeof setTimeout> | null = null;

	function startSavedPrompt(prompt: SavedPromptSummary, send: boolean): void {
		deps.startConversation({
			kind: "start",
			prompt: prompt.text,
			assistant: "analyst",
			send,
			savedPromptId: prompt.id,
		});
	}

	function runSavedPrompt(prompt: SavedPromptSummary): void {
		startSavedPrompt(prompt, true);
	}

	function draftSavedPrompt(prompt: SavedPromptSummary): void {
		startSavedPrompt(prompt, false);
	}

	function onPromptSaved(name: string): void {
		savingText.value = null;
		savedNotice.value = name;
		if (savedNoticeTimer !== null) clearTimeout(savedNoticeTimer);
		savedNoticeTimer = setTimeout(() => {
			savedNotice.value = null;
			savedNoticeTimer = null;
		}, SAVED_NOTICE_MS);
	}

	function refreshPromptsWhenEmpty(empty: boolean): void {
		if (empty) void savedPrompts.refresh();
	}

	watch(deps.isEmpty, refreshPromptsWhenEmpty, { immediate: true });

	onBeforeUnmount(() => {
		if (savedNoticeTimer !== null) clearTimeout(savedNoticeTimer);
	});

	return {
		savedRun,
		savedPrompts,
		savingText,
		savedNotice,
		runSavedPrompt,
		draftSavedPrompt,
		onPromptSaved,
	};
}
