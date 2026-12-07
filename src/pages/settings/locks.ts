import type {
  FormFieldOrGroupSerialized,
  FormFieldSerialized,
} from "@antelopejs/interface-dms/base/form-types";
import { settingsText } from "./options";

/** The pill a field the project's config sets shows beside its value. */
const CONFIG_BADGE = {
  label: settingsText("locked", "badge"),
  tone: "neutral",
} as const;

function lockField(
  field: FormFieldSerialized,
  lockedKeys: ReadonlySet<string>,
): FormFieldSerialized {
  if (!lockedKeys.has(field.id)) return field;
  const { defaultValue: _default, offersDefault: _offers, ...rest } = field;
  return { ...rest, readonly: { badge: CONFIG_BADGE } };
}

/**
 * The entry with the settings the sidecar says the project's config sets shown
 * and not edited, each under a pill saying so, and with no default to restore.
 */
export function withLocks(
  entry: FormFieldOrGroupSerialized,
  lockedKeys: ReadonlySet<string>,
): FormFieldOrGroupSerialized {
  if (!("fields" in entry)) return lockField(entry, lockedKeys);
  return {
    ...entry,
    fields: entry.fields.map((field) => lockField(field, lockedKeys)),
  };
}
