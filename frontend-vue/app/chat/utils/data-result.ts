import { z } from "zod";
import type { JsonObject, JsonValue } from "../types/json";
import { JSON_VALUE_SCHEMA } from "./json";

/** A scalar the card shows as a figure, or a cell of a table. */
type Scalar = string | number | boolean | null;

/** What the card draws a value the DMS addressed to the user as. */
type DataResultView =
	| { kind: "table"; columns: string[]; rows: string[][] }
	| { kind: "pairs"; pairs: Array<{ key: string; value: string }> }
	| { kind: "figure"; text: string }
	| { kind: "json"; text: string }
	| { kind: "error"; code: string; detail: string };

/** A shown value, with the DMS's warning when it sent one. */
export interface DataResultCard {
	view: DataResultView;
	warning?: string;
}

const SCALAR_SCHEMA: z.ZodType<Scalar> = z.union([
	z.string(),
	z.number(),
	z.boolean(),
	z.null(),
]);
const OBJECT_SCHEMA: z.ZodType<JsonObject> = z.record(
	z.string(),
	JSON_VALUE_SCHEMA,
);
const ENVELOPE_SCHEMA = z.looseObject({
	result: JSON_VALUE_SCHEMA.optional(),
	warning: z.string().optional(),
});
const ERROR_SCHEMA = z.looseObject({
	ok: z.literal(false),
	error: z.union([
		z.looseObject({ code: z.string(), detail: z.string() }),
		z
			.looseObject({ error: z.string(), detail: z.string() })
			.transform(({ error, detail }) => ({ code: error, detail })),
	]),
});

const TEXT_SCHEMA = z.string();
const NUMBER_OR_BOOLEAN_SCHEMA = z.union([z.number(), z.boolean()]);

/** The text a value is drawn as; a missing or null cell is empty. */
function stringify(value: JsonValue | undefined): string {
	if (value === undefined || value === null) return "";
	const text = TEXT_SCHEMA.safeParse(value);
	if (text.success) return text.data;
	const plain = NUMBER_OR_BOOLEAN_SCHEMA.safeParse(value);
	return plain.success ? String(plain.data) : JSON.stringify(value);
}

function parseJson(text: string): JsonValue | undefined {
	try {
		const parsed = JSON_VALUE_SCHEMA.safeParse(JSON.parse(text));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

function tableOf(rows: JsonObject[]): DataResultView {
	const columns: string[] = [];
	for (const row of rows) {
		for (const key of Object.keys(row)) {
			if (!columns.includes(key)) columns.push(key);
		}
	}
	return {
		kind: "table",
		columns,
		rows: rows.map((row) => columns.map((key) => stringify(row[key]))),
	};
}

function viewOf(result: JsonValue): DataResultView {
	if (SCALAR_SCHEMA.safeParse(result).success) {
		return {
			kind: "figure",
			text: result === null ? "null" : stringify(result),
		};
	}
	const rows = z.array(OBJECT_SCHEMA).safeParse(result);
	if (rows.success && rows.data.length > 0) return tableOf(rows.data.slice());
	const object = OBJECT_SCHEMA.safeParse(result);
	if (object.success && Object.keys(object.data).length > 0) {
		const entries = Object.entries(object.data);
		if (entries.every(([, value]) => SCALAR_SCHEMA.safeParse(value).success)) {
			return {
				kind: "pairs",
				pairs: entries.map(([key, value]) => ({
					key,
					value: stringify(value),
				})),
			};
		}
	}
	return { kind: "json", text: JSON.stringify(result, null, 2) };
}

/**
 * What a value the DMS addressed to the user draws as: a table for a list of
 * objects, pairs for a flat object, a figure for a scalar, an error for a
 * script's failure or the DMS's refusal, and pretty JSON for the rest. Text that is not the DMS's
 * JSON is shown as it came.
 */
export function classifyDataResult(content: string): DataResultCard {
	const parsed = parseJson(content);
	if (parsed === undefined) return { view: { kind: "json", text: content } };
	const failure = ERROR_SCHEMA.safeParse(parsed);
	if (failure.success) {
		return {
			view: {
				kind: "error",
				code: failure.data.error.code,
				detail: failure.data.error.detail,
			},
		};
	}
	const envelope = ENVELOPE_SCHEMA.safeParse(parsed);
	if (!envelope.success || envelope.data.result === undefined) {
		return { view: { kind: "json", text: JSON.stringify(parsed, null, 2) } };
	}
	const card: DataResultCard = { view: viewOf(envelope.data.result) };
	if (envelope.data.warning !== undefined) card.warning = envelope.data.warning;
	return card;
}
