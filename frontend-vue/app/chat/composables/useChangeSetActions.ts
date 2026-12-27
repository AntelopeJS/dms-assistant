import { type Ref, ref, watch } from "vue";
import { CLIENT_MESSAGE_TYPES } from "../constants/protocol";
import type { JsonValue } from "../types/json";
import type {
	ChangeSetActionMessage,
	ChangeSetSummary,
	ClientMessage,
} from "../types/protocol";

/** What the dashboard's authenticated fetch gives the chat. */
export interface ChatApi {
	get: <T>(path: string) => Promise<T>;
	post: <T>(path: string, body?: JsonValue) => Promise<T>;
}

interface UndoConflict {
	changeSetId: string;
	number: number;
	title: string;
	files: string[];
}

interface UndoOverlaps {
	alone: string[];
	withLater: string[];
}

interface UndoPreview {
	conflicts: UndoConflict[];
	overlaps: UndoOverlaps;
}

/** An undo waiting on the user: later sets touch the same files, or later lines overlap. */
export interface PendingUndo extends UndoPreview {
	changeSetId: string;
	number: number;
}

export interface UseChangeSetActionsOptions {
	activeId: Ref<string>;
	changeSets: Ref<Record<string, ChangeSetSummary>>;
	send: (msg: ClientMessage) => boolean;
	api: ChatApi | null;
}

export interface UseChangeSetActionsResult {
	busyIds: Ref<ReadonlySet<string>>;
	pendingUndo: Ref<PendingUndo | null>;
	undo: (changeSetId: string) => Promise<void>;
	redo: (changeSetId: string) => void;
	/**
	 * Answers the question: with the later sets, or this one alone. It lets the
	 * undo drop the overlapping lines the question named for that choice.
	 */
	confirmUndo: (includeLater: boolean) => void;
	cancelUndo: () => void;
}

const BUSY_TIMEOUT_MS = 10_000;

function undoPreviewPath(changeSetId: string): string {
	return `/ai/changes/${encodeURIComponent(changeSetId)}/undo-preview`;
}

/**
 * Undo and Redo from the chat's change set cards. Undo first asks the backend
 * which later sets touch the same files and which later lines overlap, and lets
 * the user choose when some do: undoing one alone may leave code that does not
 * compile, and overlapping lines are lost.
 */
export function useChangeSetActions(
	options: UseChangeSetActionsOptions,
): UseChangeSetActionsResult {
	const busyIds = ref<ReadonlySet<string>>(new Set());
	const previewing = new Set<string>();
	const stateAtAction = new Map<string, string | undefined>();
	const pendingUndo = ref<PendingUndo | null>(null);

	const setBusy = (id: string, isBusy: boolean): void => {
		const next = new Set(busyIds.value);
		if (isBusy) next.add(id);
		else next.delete(id);
		busyIds.value = next;
	};

	const changeSetOf = (id: string): ChangeSetSummary | undefined =>
		Object.hasOwn(options.changeSets.value, id)
			? options.changeSets.value[id]
			: undefined;

	const act = (
		changeSetId: string,
		action: "undo" | "redo",
		choice: Pick<ChangeSetActionMessage, "includeLater" | "dropOverlaps"> = {},
		conversationId = options.activeId.value,
	): void => {
		const message: ChangeSetActionMessage = {
			type: CLIENT_MESSAGE_TYPES.CHANGE_SET_ACTION,
			conversationId,
			changeSetId,
			action,
			...choice,
		};
		const isSent = options.send(message);
		if (!isSent) return;
		stateAtAction.set(changeSetId, changeSetOf(changeSetId)?.state);
		setBusy(changeSetId, true);
		setTimeout(() => setBusy(changeSetId, false), BUSY_TIMEOUT_MS);
	};

	watch(options.changeSets, (sets) => {
		const settled = [...busyIds.value].filter(
			(id) => sets[id]?.state !== stateAtAction.get(id),
		);
		settled.forEach((id) => setBusy(id, false));
	});

	const previewOf = async (
		changeSetId: string,
	): Promise<UndoPreview | null> => {
		if (options.api === null) return null;
		try {
			return await options.api.get<UndoPreview>(undoPreviewPath(changeSetId));
		} catch {
			return null;
		}
	};

	const undo = async (changeSetId: string): Promise<void> => {
		if (previewing.has(changeSetId) || busyIds.value.has(changeSetId)) return;
		previewing.add(changeSetId);
		const conversationId = options.activeId.value;
		const preview = await previewOf(changeSetId);
		previewing.delete(changeSetId);
		if (
			preview === null ||
			(preview.conflicts.length === 0 && preview.overlaps.alone.length === 0)
		) {
			act(changeSetId, "undo", {}, conversationId);
			return;
		}
		const number = changeSetOf(changeSetId)?.number ?? 0;
		const { conflicts, overlaps } = preview;
		pendingUndo.value = { changeSetId, number, conflicts, overlaps };
	};

	return {
		busyIds,
		pendingUndo,
		undo,
		redo: (changeSetId) => act(changeSetId, "redo"),
		confirmUndo: (includeLater) => {
			const pending = pendingUndo.value;
			pendingUndo.value = null;
			if (pending === null) return;
			const { alone, withLater } = pending.overlaps;
			const dropped = includeLater ? withLater : alone;
			act(pending.changeSetId, "undo", {
				...(includeLater && { includeLater }),
				...(dropped.length > 0 && { dropOverlaps: true }),
			});
		},
		cancelUndo: () => {
			pendingUndo.value = null;
		},
	};
}
