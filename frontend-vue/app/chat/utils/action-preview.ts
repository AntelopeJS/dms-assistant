import { z } from "zod";
import type { Translate } from "../composables/useChatI18n";
import type { JsonValue } from "../types/json";
import type { ActionPreview } from "../types/protocol";
import { toText } from "./json";
import type { PermissionCardText } from "./permission-view";
import type { NamedArgument } from "./tool-lexicon";

const TRANSLATION_KEY_MARK = "$";
const DESTRUCTIVE_TONE = "error";

/** A label the DMS sends as a translation key (`$…`), in the user's language. */
export function dmsLabel(label: string, t: Translate): string {
	return label.startsWith(TRANSLATION_KEY_MARK)
		? t(label.slice(TRANSLATION_KEY_MARK.length))
		: label;
}

const LANGUAGE_TAG = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const TEXT_BY_LANGUAGE_SCHEMA = z
	.record(z.string().regex(LANGUAGE_TAG), z.string().nullable())
	.refine((texts) => Object.keys(texts).length > 0);

function valueText(value: JsonValue, t: Translate): string {
	if (value === null) return t("dms_assistant.panel.approvals.empty_value");
	return toText(value) ?? JSON.stringify(value);
}

/** A language by its name in the interface language, by its tag when the browser cannot name it. */
function languageName(language: string, locale: string): string {
	try {
		return (
			new Intl.DisplayNames([locale], { type: "language" }).of(language) ??
			language
		);
	} catch {
		return language;
	}
}

function inLanguage(name: string, language: string, locale: string): string {
	return `${name} (${languageName(language, locale)})`;
}

/**
 * The lines of one value: one per language for a translated field's text,
 * which the DMS sends by language, one line otherwise.
 */
function valueLines(
	name: string,
	value: JsonValue,
	t: Translate,
	locale: string,
): NamedArgument[] {
	const texts = TEXT_BY_LANGUAGE_SCHEMA.safeParse(value);
	if (!texts.success) return [{ name, value: valueText(value, t) }];
	return Object.entries(texts.data).map(([language, text]) => ({
		name: inLanguage(name, language, locale),
		value: valueText(text, t),
	}));
}

/**
 * The words of a card asking to confirm a dashboard action: the action and
 * its page by their labels, then the table by its title and the row count.
 * The table's internal id never shows.
 */
export function actionCardText(
	preview: ActionPreview,
	t: Translate,
): PermissionCardText {
	const { count } = preview.rows;
	const sub = [
		dmsLabel(preview.table.title, t),
		count > 0
			? t("dms_assistant.panel.approvals.action_rows", { count }, count)
			: "",
	].filter((part) => part !== "");
	return {
		title: t("dms_assistant.panel.approvals.action_title", {
			action: dmsLabel(preview.action.label, t),
			page: dmsLabel(preview.page.title ?? preview.page.path, t),
		}),
		sub: sub.join(" · "),
		onceLabel: t("dms_assistant.panel.approvals.once_action"),
		allowLabel: t("dms_assistant.panel.approvals.confirm_action"),
		why: t("dms_assistant.panel.approvals.why_action"),
	};
}

function rowsLine(preview: ActionPreview, t: Translate): NamedArgument[] {
	const { named, count } = preview.rows;
	if (named.length === 0) return [];
	const names = named.map((row) => row.label).join(", ");
	const more = count - named.length;
	const value =
		more > 0
			? `${names} ${t("dms_assistant.panel.approvals.action_more_rows", { count: more })}`
			: names;
	return [
		{
			name: t("dms_assistant.panel.approvals.action_rows", { count }, count),
			value,
		},
	];
}

/**
 * What an action card lists: its rows, three by name and a count, the
 * changes of an edit, a translated field's once per language it changes in,
 * each value of the action's dialog by its label, the values of an add the
 * dialog does not name, a translated text once per language, and the impact
 * lines of the action's own dialog. `locale` names the languages.
 */
export function actionPreviewRows(
	preview: ActionPreview,
	t: Translate,
	locale: string,
): NamedArgument[] {
	const changes = (preview.diff ?? []).flatMap((row) =>
		row.changes.map((change) => {
			const field = `${row.label} · ${dmsLabel(change.label ?? change.field, t)}`;
			return {
				name:
					change.language === undefined
						? field
						: inLanguage(field, change.language, locale),
				value: `${valueText(change.before, t)} → ${valueText(change.after, t)}`,
			};
		}),
	);
	const fields = (preview.fields ?? []).flatMap((field) =>
		valueLines(dmsLabel(field.label ?? field.id, t), field.value, t, locale),
	);
	const named = new Set((preview.fields ?? []).map((field) => field.id));
	const values = Object.entries(preview.values ?? {}).flatMap(
		([field, value]) =>
			value === undefined || named.has(field)
				? []
				: valueLines(field, value, t, locale),
	);
	const impact = (preview.dialog?.impact ?? []).map((line) => ({
		name: dmsLabel(line.label, t),
		value: line.count === undefined ? "" : String(line.count),
	}));
	return [...rowsLine(preview, t), ...changes, ...fields, ...values, ...impact];
}

/** Whether the card wears the danger tone: the DMS marked the action destructive or its dialog red. */
export function isDestructiveAction(preview: ActionPreview): boolean {
	return (
		preview.action.destructive || preview.dialog?.tone === DESTRUCTIVE_TONE
	);
}

/** Whether what the user typed is the confirmation text the action's dialog asks for. */
export function matchesConfirmText(
	preview: ActionPreview,
	typed: string,
): boolean {
	const expected = preview.dialog?.confirmText;
	if (expected === undefined) return true;
	const value = typed.trim();
	return preview.dialog?.confirmTextCaseInsensitive === true
		? value.toLowerCase() === expected.toLowerCase()
		: value === expected;
}
