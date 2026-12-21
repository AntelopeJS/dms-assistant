import { onBeforeUnmount, onMounted, type Ref } from "vue";

const HISTORY_KEY = "j";

export interface HistoryShortcutDeps {
	isOpen: Ref<boolean>;
	open: () => void;
}

function isHistoryCombo(event: KeyboardEvent): boolean {
	return (
		(event.metaKey || event.ctrlKey) &&
		!event.shiftKey &&
		event.key.toLowerCase() === HISTORY_KEY
	);
}

/** Cmd/Ctrl+J anywhere on the page opens the conversation history, or closes it when open. */
export function useHistoryShortcut(deps: HistoryShortcutDeps): void {
	function onDocumentKeydown(event: KeyboardEvent): void {
		if (!isHistoryCombo(event)) return;
		event.preventDefault();
		if (deps.isOpen.value) deps.isOpen.value = false;
		else deps.open();
	}

	onMounted(() => document.addEventListener("keydown", onDocumentKeydown));
	onBeforeUnmount(() =>
		document.removeEventListener("keydown", onDocumentKeydown),
	);
}
