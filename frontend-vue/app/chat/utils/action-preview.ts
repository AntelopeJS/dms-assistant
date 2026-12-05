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

function valueText(value: JsonValue, t: Translate): string {
	if (value === null) return t("dms_assistant.panel.approvals.empty_value");
	return toText(value) ?? JSON.stringify(value);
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
	const table = preview.table.title;
	const sub = [
		table === undefined ? "" : dmsLabel(table, t),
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
 * changes of an edit, each value of the action's dialog by its label, the
 * values of an add the dialog does not name, and the impact lines of the
 * action's own dialog.
 */
export function actionPreviewRows(
	preview: ActionPreview,
	t: Translate,
): NamedArgument[] {
	const changes = (preview.diff ?? []).flatMap((row) =>
		row.changes.map((change) => ({
			name: `${row.label} · ${dmsLabel(change.label ?? change.field, t)}`,
			value: `${valueText(change.before, t)} → ${valueText(change.after, t)}`,
		})),
	);
	const fields = (preview.fields ?? []).map((field) => ({
		name: dmsLabel(field.label ?? field.field, t),
		value: valueText(field.value, t),
	}));
	const named = new Set((preview.fields ?? []).map((field) => field.field));
	const values = Object.entries(preview.values ?? {}).flatMap(
		([field, value]) =>
			value === undefined || named.has(field)
				? []
				: [{ name: field, value: valueText(value, t) }],
	);
	const impact = (preview.dialog?.impact ?? []).map((line) => ({
		name: dmsLabel(line.label, t),
		value: line.count === undefined ? "" : String(line.count),
	}));
	return [
		...rowsLine(preview, t),
		...changes,
		...fields,
		...values,
		...impact,
	];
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
