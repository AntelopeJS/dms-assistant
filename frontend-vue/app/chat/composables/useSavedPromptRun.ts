import { type Ref, ref, watch } from "vue";

export interface SavedPromptRunDeps {
	activeId: Readonly<Ref<string>>;
}

/**
 * The saved prompt a conversation was started from, until its first message
 * goes: that message names it, so the conversation is recorded as the
 * prompt's run. Leaving the conversation forgets it.
 */
export function useSavedPromptRun(deps: SavedPromptRunDeps) {
	const savedPromptId = ref<string | null>(null);

	watch(
		deps.activeId,
		() => {
			savedPromptId.value = null;
		},
		{ flush: "sync" },
	);

	function begin(id: string | undefined): void {
		savedPromptId.value = id ?? null;
	}

	function take(): { savedPromptId?: string } {
		const id = savedPromptId.value;
		savedPromptId.value = null;
		return id === null ? {} : { savedPromptId: id };
	}

	return { begin, take };
}
