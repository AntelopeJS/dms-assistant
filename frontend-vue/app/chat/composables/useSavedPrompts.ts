import { type Ref, ref } from "vue";
import { z } from "zod";
import { EMPTY_CHAT_PROMPTS, SAVED_PROMPTS_PATH } from "../constants/protocol";
import type { ChatApi } from "./useChangeSetActions";

/** A saved prompt as the chat offers it. */
export interface SavedPromptSummary {
	id: string;
	name: string;
	text: string;
}

/** Why a save was refused: the server's message key and its values, else none. */
export interface SaveRefusal {
	field?: string;
	messageKey?: string;
	params: Record<string, number | string>;
}

export type SaveOutcome =
	| { ok: true; prompt: SavedPromptSummary }
	| { ok: false; refusal: SaveRefusal };

export interface UseSavedPromptsResult {
	/** The member's first saved prompts, by name; empty until read, and after a failed read. */
	prompts: Ref<SavedPromptSummary[]>;
	refresh: () => Promise<void>;
	save: (name: string, text: string) => Promise<SaveOutcome>;
}

const SAVED_PROMPT_SCHEMA = z.object({
	_id: z.string(),
	name: z.string(),
	text: z.string(),
});

const LIST_SCHEMA = z.object({ results: z.array(z.unknown()) });

const REFUSAL_SCHEMA = z.object({
	data: z.object({
		field: z.string().optional(),
		message: z.string().optional(),
		params: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
	}),
});

const I18N_SENTINEL = "$";

function summaryOf(value: unknown): SavedPromptSummary | null {
	const parsed = SAVED_PROMPT_SCHEMA.safeParse(value);
	if (!parsed.success) return null;
	const { _id, name, text } = parsed.data;
	return { id: _id, name, text };
}

/** The refusal an authenticated fetch threw: the body the route answered, when it named one. */
function refusalOf(error: unknown): SaveRefusal {
	const parsed = REFUSAL_SCHEMA.safeParse(error);
	if (!parsed.success) return { params: {} };
	const { field, message, params } = parsed.data.data;
	const refusal: SaveRefusal = { params: params ?? {} };
	if (field !== undefined) refusal.field = field;
	if (message?.startsWith(I18N_SENTINEL) === true)
		refusal.messageKey = message.slice(I18N_SENTINEL.length);
	return refusal;
}

/**
 * The member's saved prompts, through the dashboard's authenticated fetch:
 * the first few the empty chat offers, and a message saved as a new one.
 * Without the fetch (the panel outside the dashboard) the list stays empty
 * and a save is refused.
 */
export function useSavedPrompts(api: ChatApi | null): UseSavedPromptsResult {
	const prompts = ref<SavedPromptSummary[]>([]);

	async function refresh(): Promise<void> {
		if (api === null) return;
		try {
			const answer = LIST_SCHEMA.safeParse(await api.get(SAVED_PROMPTS_PATH));
			prompts.value = answer.success
				? answer.data.results
						.map(summaryOf)
						.filter((prompt): prompt is SavedPromptSummary => prompt !== null)
						.slice(0, EMPTY_CHAT_PROMPTS)
				: [];
		} catch {
			prompts.value = [];
		}
	}

	async function save(name: string, text: string): Promise<SaveOutcome> {
		if (api === null) return { ok: false, refusal: { params: {} } };
		try {
			const prompt = summaryOf(
				await api.post(SAVED_PROMPTS_PATH, { name, text }),
			);
			if (prompt === null) return { ok: false, refusal: { params: {} } };
			void refresh();
			return { ok: true, prompt };
		} catch (error) {
			return { ok: false, refusal: refusalOf(error) };
		}
	}

	return { prompts, refresh, save };
}
