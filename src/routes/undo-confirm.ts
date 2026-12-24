import { serializeConfirmDialog } from "@antelopejs/interface-dms/base/confirm-dialog";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types";
import type { ConfirmDialog } from "@antelopejs/interface-dms/base/types";
import { I18N_SECTIONS } from "../constants/i18n";
import type { UndoConflict, UndoPreview } from "../types";
import { i18nKey } from "../vocabulary";

/** Field of the dialog sent with the undo request. */
export const INCLUDE_LATER_FIELD = "includeLater";
/** Field of the dialog that lets the undo drop later lines. */
export const DROP_OVERLAPS_FIELD = "dropOverlaps";
const CONFLICT_ICON = "i-ph-warning";

function text(key: string): string {
  return i18nKey(I18N_SECTIONS.CHANGES_TABLE, "undo_confirm", key);
}

function descriptionKey(conflicts: number): string {
  if (conflicts === 0) return "description";
  return conflicts === 1 ? "description_conflict" : "description_conflicts";
}

function conflictImpact(conflict: UndoConflict) {
  return {
    icon: CONFLICT_ICON,
    label: `#${conflict.number} · ${conflict.title}`,
    count: conflict.files.length,
  };
}

function includeLaterField() {
  return {
    id: INCLUDE_LATER_FIELD,
    type: new DefaultDataTypes.BooleanType({
      label: text("include_later"),
      description: text("include_later_hint"),
    }),
    defaultValue: true,
  };
}

/** Says which of the dialog's choices the overlaps belong to, when only one has some. */
function overlapsHintKey({ alone, withLater }: UndoPreview["overlaps"]) {
  if (withLater.length === 0) return "drop_overlaps_hint_alone";
  if (alone.length === 0) return "drop_overlaps_hint_together";
  return "drop_overlaps_hint";
}

function dropOverlapsField(overlaps: UndoPreview["overlaps"]) {
  return {
    id: DROP_OVERLAPS_FIELD,
    type: new DefaultDataTypes.BooleanType({
      label: text("drop_overlaps"),
      description: text(overlapsHintKey(overlaps)),
    }),
    defaultValue: false,
  };
}

/**
 * The dialog Undo asks in, worded from the sidecar's preview: how many files
 * it touches, the later change sets touching the same files, with the choice
 * to undo them together (the safe default), and the files whose later lines
 * overlap the undone ones, with the choice to drop those lines (off, so the
 * undo is refused). DMS pluralizes the text on `count`, here the files undone;
 * the later change sets get a key of their own, one or several.
 */
export function undoConfirmDialog(preview: UndoPreview) {
  const conflicts = preview.conflicts.length;
  const overlaps = [
    ...new Set([...preview.overlaps.alone, ...preview.overlaps.withLater]),
  ];
  const fields = [
    ...(conflicts > 0 ? [includeLaterField()] : []),
    ...(overlaps.length > 0 ? [dropOverlapsField(preview.overlaps)] : []),
  ];
  const dialog: ConfirmDialog = {
    title: text("title"),
    description: text(descriptionKey(conflicts)),
    params: {
      count: preview.files.length,
      conflicts,
      overlaps: overlaps.join(", "),
    },
    icon: "i-ph-arrow-counter-clockwise",
    color: "warning",
    confirmLabel: text("confirm"),
    impact: preview.conflicts.map(conflictImpact),
    fields: fields.length > 0 ? fields : undefined,
  };
  return serializeConfirmDialog(dialog);
}
