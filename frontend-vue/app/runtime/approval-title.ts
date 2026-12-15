import { type Ref, watch } from "vue";
import type { Translate } from "../chat/composables/useChatI18n";

interface WrittenTitle {
	title: string;
	page: string;
}

const HEAD_OBSERVER_OPTIONS: NonNullable<
	Parameters<MutationObserver["observe"]>[1]
> = {
	subtree: true,
	childList: true,
	characterData: true,
};

let written: WrittenTitle | null = null;

/** The page's own title, without the approval prefix this module writes into the tab's. */
export function pageTitle(): string {
	return written !== null && document.title === written.title
		? written.page
		: document.title;
}

function show(prefix: string | null): void {
	const page = pageTitle();
	if (prefix === null) {
		written = null;
		if (document.title !== page) document.title = page;
		return;
	}
	const title = page === "" ? prefix.replace(/ · $/, "") : prefix + page;
	written = { title, page };
	if (document.title !== title) document.title = title;
}

interface InstallApprovalTitleOptions {
	pendingApprovals: Readonly<Ref<number>>;
	t: Translate;
}

/**
 * Puts `(N) Approval needed · ` before the tab's title while approvals wait in
 * any chat, so a request left in a background tab shows before it expires.
 * The prefix follows each title the host sets, and the returned stop removes it.
 */
export function installApprovalTitle(
	options: InstallApprovalTitleOptions,
): () => void {
	const prefix = (): string | null => {
		const count = options.pendingApprovals.value;
		return count > 0
			? `(${count}) ${options.t("dms_assistant.panel.title.approval_needed")} · `
			: null;
	};
	const stopWatch = watch(prefix, show, { immediate: true });
	const observer = new MutationObserver(() => show(prefix()));
	observer.observe(document.head, HEAD_OBSERVER_OPTIONS);
	return () => {
		observer.disconnect();
		stopWatch();
		show(null);
	};
}
