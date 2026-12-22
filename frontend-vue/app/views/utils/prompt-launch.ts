import { z } from "zod";
import type { AssistantSession } from "../../runtime/assistant-session";

/** The queries of the Prompts page that hand something to the chat panel. */
const PROMPT_LAUNCH_QUERIES = {
	conversation: "conversation",
	run: "run",
	draft: "draft",
} as const;

const SAVED_PROMPTS_PATH = "/ai/prompts";

/** A route's query, as the dashboard's router reads it. */
export type RouteQuery = Readonly<
	Record<string, string | null | readonly (string | null)[] | undefined>
>;

/** What the Prompts page's query asks of the chat panel. */
export type PromptLaunchRequest =
	| { kind: "open"; conversationId: string }
	| { kind: "run" | "draft"; promptId: string };

const QUERY_VALUE_SCHEMA = z.string().min(1);
const QUERY_ENTRY_SCHEMA = z.union([
	z.array(z.string().nullable()).transform((values) => values[0]),
	z.string().nullable(),
]);
const LIST_SCHEMA = z.object({
	results: z.array(z.looseObject({ _id: z.string(), text: z.string() })),
});

function queryValue(query: RouteQuery, key: string): string | undefined {
	if (!Object.hasOwn(query, key)) return undefined;
	const entry = QUERY_ENTRY_SCHEMA.safeParse(query[key]);
	const value = QUERY_VALUE_SCHEMA.safeParse(entry.success ? entry.data : null);
	return value.success ? value.data : undefined;
}

/**
 * The request the page's query carries: a conversation to open (a
 * notification's link, a row's last run), else a saved prompt to run, else
 * one to use as a draft.
 */
export function launchRequestOf(query: RouteQuery): PromptLaunchRequest | null {
	const conversationId = queryValue(query, PROMPT_LAUNCH_QUERIES.conversation);
	if (conversationId !== undefined) return { kind: "open", conversationId };
	const runId = queryValue(query, PROMPT_LAUNCH_QUERIES.run);
	if (runId !== undefined) return { kind: "run", promptId: runId };
	const draftId = queryValue(query, PROMPT_LAUNCH_QUERIES.draft);
	if (draftId !== undefined) return { kind: "draft", promptId: draftId };
	return null;
}

/** The page's query without the requests it carried, so a reload or Back asks nothing again. */
export function queryWithoutLaunch<Value>(
	query: Readonly<Record<string, Value>>,
): Record<string, Value> {
	const keys = new Set<string>(Object.values(PROMPT_LAUNCH_QUERIES));
	return Object.fromEntries(
		Object.entries(query).filter(([key]) => !keys.has(key)),
	);
}

/** What happened to a request: done, or the saved prompt it named is not the member's. */
export type PromptLaunchOutcome = "done" | "not_found";

/**
 * Hands the request to the chat panel through the session's intents: the
 * conversation opens, or the saved prompt, read from the member's list,
 * starts a new Analyst conversation, sent (Run) or left in the composer
 * (Use as draft).
 */
export async function launchPrompt(
	request: PromptLaunchRequest,
	session: Pick<
		AssistantSession,
		"openConversation" | "startSavedPrompt" | "api"
	>,
): Promise<PromptLaunchOutcome> {
	if (request.kind === "open") {
		session.openConversation(request.conversationId);
		return "done";
	}
	const list = LIST_SCHEMA.safeParse(await session.api.get(SAVED_PROMPTS_PATH));
	const prompt = list.success
		? list.data.results.find((result) => result._id === request.promptId)
		: undefined;
	if (prompt === undefined) return "not_found";
	session.startSavedPrompt(
		{ id: prompt._id, text: prompt.text },
		request.kind === "run",
	);
	return "done";
}
