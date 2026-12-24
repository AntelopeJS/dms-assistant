import * as z from "zod/mini";

/**
 * The event the mockup editor of the DMS dispatches on `window` to hand a
 * prompt to the assistant. Mirrors `MOCKUP_ASSISTANT_PROMPT_EVENT` of dms until
 * dms exports it.
 */
export const MOCKUP_ASSISTANT_PROMPT_EVENT = "dms:assistant-prompt";

/**
 * The event the panel dispatches on `window` when a `build` or
 * `resolve-comments` run of a mockup starts or ends. Its detail is a
 * {@link MockupAssistantRun}.
 */
export const MOCKUP_ASSISTANT_RUN_EVENT = "dms:assistant-run";

/**
 * The event the mockup viewer dispatches on `window`, with no detail, to ask
 * for the runs going on: the panel answers with a
 * {@link MOCKUP_ASSISTANT_RUN_EVENT} of `running: true` for each.
 */
export const MOCKUP_ASSISTANT_RUN_QUERY_EVENT = "dms:assistant-run-query";

const MAX_TEXT_LENGTH = 20_000;
const MAX_NAME_LENGTH = 500;

const NameSchema = z
	.string()
	.check(z.minLength(1), z.maxLength(MAX_NAME_LENGTH));

/** A mockup's display title, beside its folder name. The message to the agent quotes both when they differ. */
const TitleSchema = z.optional(z.string().check(z.maxLength(MAX_NAME_LENGTH)));

/** The mockup block a prompt is about, in the spec's own terms. */
const MockupBlockSchema = z.object({
	mockup: NameSchema,
	page: NameSchema,
	path: NameSchema,
	type: z.optional(NameSchema),
});

const PromptSourceSchema = z.enum(["connect-data", "custom-zone"]);

/** A prompt about a block: it fills the composer, with the block as context, and is never sent. */
const BlockPromptSchema = z.object({
	prompt: z.string().check(z.maxLength(MAX_TEXT_LENGTH)),
	block: z.optional(MockupBlockSchema),
	source: PromptSourceSchema,
});

/**
 * "Build it": `prompt` is the name of the mockup to build, and no block is
 * sent. `title` is its display title. `target.pageRef` names an existing page
 * to build into ("Edit as mockup"), which the build updates instead of
 * creating a page.
 */
const BuildPromptSchema = z.object({
	prompt: NameSchema,
	title: TitleSchema,
	source: z.literal("build"),
	target: z.optional(z.object({ pageRef: NameSchema })),
});

/**
 * "Resolve with AI": `prompt` is the name of the mockup whose open comments
 * the assistant applies and resolves, `title` its display title. `page` limits
 * the run to the comments of one page of its spec.
 */
const ResolveCommentsPromptSchema = z.object({
	prompt: NameSchema,
	title: TitleSchema,
	source: z.literal("resolve-comments"),
	page: z.optional(NameSchema),
});

/**
 * "+ New mockup": `prompt` is the start of a sentence the user finishes, such
 * as "Draft a mockup of ". It opens a new conversation and is never sent.
 */
const NewMockupPromptSchema = z.object({
	prompt: z.string().check(z.minLength(1), z.maxLength(MAX_TEXT_LENGTH)),
	source: z.literal("new-mockup"),
});

/** The `detail` of {@link MOCKUP_ASSISTANT_PROMPT_EVENT}. Mirrors `MockupAssistantPrompt` of dms. */
const MockupAssistantPromptSchema = z.union([
	BuildPromptSchema,
	ResolveCommentsPromptSchema,
	NewMockupPromptSchema,
	BlockPromptSchema,
]);

/** The prompts that start a run of the assistant on a mockup. */
export const MockupRunSourceSchema = z.enum(["build", "resolve-comments"]);

type MockupRunSource = z.infer<typeof MockupRunSourceSchema>;

/**
 * The `detail` of {@link MOCKUP_ASSISTANT_RUN_EVENT}: the run of `source` on
 * the mockup whose folder name is `mockup` is going on (`running`) or over,
 * whether it finished, failed or was stopped.
 */
export interface MockupAssistantRun {
	/** The mockup's folder name. */
	mockup: string;
	/** The prompt that started the run. */
	source: MockupRunSource;
	/** `true` when the run starts, `false` when it is over. */
	running: boolean;
}

export type MockupBlock = z.infer<typeof MockupBlockSchema>;
export type MockupAssistantPrompt = z.infer<typeof MockupAssistantPromptSchema>;

/**
 * Takes every {@link MOCKUP_ASSISTANT_PROMPT_EVENT} whose detail parses, and
 * cancels it so the editor keeps its copy-the-prompt fallback closed. A detail
 * that does not parse is left to the editor.
 */
export function installAssistantPromptListener(
	onPrompt: (prompt: MockupAssistantPrompt) => void,
): () => void {
	const handler = (event: Event): void => {
		if (!(event instanceof CustomEvent)) return;
		const parsed = MockupAssistantPromptSchema.safeParse(event.detail);
		if (!parsed.success) return;
		event.preventDefault();
		onPrompt(parsed.data);
	};
	window.addEventListener(MOCKUP_ASSISTANT_PROMPT_EVENT, handler);
	return () =>
		window.removeEventListener(MOCKUP_ASSISTANT_PROMPT_EVENT, handler);
}
