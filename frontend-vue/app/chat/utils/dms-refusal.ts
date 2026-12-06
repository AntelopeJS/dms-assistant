import { z } from "zod";
import type { JsonValue } from "../types/json";
import { JSON_VALUE_SCHEMA, toText } from "./json";

const HIDDEN_FROM_AI = "redacted";

const BLOCKS_SCHEMA = z.array(JSON_VALUE_SCHEMA);
const TEXT_BLOCK_SCHEMA = z.object({ text: z.string() });
const CONTENT_SCHEMA = z.object({ content: BLOCKS_SCHEMA });

const REFUSAL_SCHEMA = z.object({
	ok: z.literal(false),
	error: z.union([
		z.object({ code: z.string() }),
		z.object({ error: z.string() }),
	]),
});

function textsOf(result: JsonValue | undefined): string[] {
	const text = toText(result);
	if (text !== null) return [text];
	const blocks = BLOCKS_SCHEMA.safeParse(result);
	if (blocks.success)
		return blocks.data.flatMap((block) => {
			const textBlock = TEXT_BLOCK_SCHEMA.safeParse(block);
			return textBlock.success ? [textBlock.data.text] : textsOf(block);
		});
	const wrapped = CONTENT_SCHEMA.safeParse(result);
	return wrapped.success ? textsOf(wrapped.data.content) : [];
}

function refusalCodeOf(text: string): string | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return undefined;
	}
	const refusal = REFUSAL_SCHEMA.safeParse(parsed);
	if (!refusal.success) return undefined;
	const { error } = refusal.data;
	return "code" in error ? error.code : error.error;
}

/**
 * Whether a tool call's result is the DMS refusing it because it reaches a
 * field hidden from AI, as its action tools (`error.code`) and its data tools
 * (`error.error`) answer it, in the result shapes the agents report.
 */
export function isHiddenFromAiRefusal(result: JsonValue | undefined): boolean {
	return textsOf(result).some((text) => refusalCodeOf(text) === HIDDEN_FROM_AI);
}
