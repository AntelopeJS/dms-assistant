import { z } from "zod";
import type { ComponentInfoSerialized } from "@antelopejs/interface-dms/component";
import type {
  FormFieldOrGroupSerialized,
  FormFieldSerialized,
  FormPropsSerialized,
} from "@antelopejs/interface-dms/base/form-types";
import type { DefaultValue } from "@antelopejs/interface-dms/base/types/form-values";
import { asFormValues, type SettingsBody } from "../../sidecar/settings-values";
import { isSidecarDisabled } from "../../lifecycle/spawn-sidecar";
import { isJsonBody, type JsonBody, readSidecar } from "../../sidecar";
import { CODEX_PROVIDER, settingsText } from "./options";

const SETTINGS_PATH = "/settings";

interface ProviderAvailability {
  available: boolean;
  reason?: string;
  code?: string;
}

const REASON_TEXTS = new Map([
  ["codex_not_signed_in", settingsText("provider", "codex_not_signed_in")],
]);

function reasonOf(provider: ProviderAvailability): string {
  const own =
    provider.code === undefined ? undefined : REASON_TEXTS.get(provider.code);
  return own ?? provider.reason ?? settingsText("provider", "unavailable");
}

/** A model of Codex's own catalog, as the sidecar lists it. */
interface CodexModel {
  id: string;
  displayName: string;
  description: string;
  efforts: { effort: string; description: string }[];
  isDefault: boolean;
}

/** What the sidecar's settings say this install can do, and its defaults. */
interface SidecarCapabilities {
  providers?: Record<string, ProviderAvailability | undefined>;
  /** The models Codex offers, read from its own catalog; none where it cannot run. */
  codexModels?: CodexModel[];
  /** The model of Codex's catalog the settings hold, if one is chosen. */
  codexModel?: string | null;
  /** The sidecar's `DEFAULT_SETTINGS`: the one source of the module defaults. */
  defaults?: SettingsBody;
}

const JSON_ANSWER = z.custom<JsonBody>(isJsonBody);

const CAPABILITIES_ANSWER: z.ZodType<SidecarCapabilities> = z.looseObject({
  providers: z
    .record(
      z.string(),
      z
        .looseObject({
          available: z.boolean(),
          reason: z.string().optional(),
        })
        .optional(),
    )
    .optional(),
  defaults: z.record(z.string(), JSON_ANSWER).optional(),
  codexModel: z.string().nullable().optional().catch(undefined),
  codexModels: z
    .array(
      z.looseObject({
        id: z.string(),
        displayName: z.string(),
        description: z.string(),
        efforts: z.array(
          z.looseObject({ effort: z.string(), description: z.string() }),
        ),
        isDefault: z.boolean(),
      }),
    )
    .optional()
    .catch(undefined),
});

const OPTIONS_WITH_ITEMS = z.looseObject({
  items: z.array(z.looseObject({ value: z.string() })).optional(),
});

/** An option turned off for this request, with why in place of its text. */
interface OptionLock {
  fieldId: string;
  value: string;
  reason: string;
}

function lockItems(
  component: ComponentInfoSerialized,
  lock: OptionLock,
): ComponentInfoSerialized {
  const parsed = OPTIONS_WITH_ITEMS.safeParse(component.options ?? {});
  if (!parsed.success) return component;
  const options = parsed.data;
  const items = (options.items ?? []).map((item) =>
    item.value === lock.value
      ? { ...item, disabled: true, description: lock.reason }
      : item,
  );
  return { ...component, options: { ...options, items } };
}

function lockField(
  entry: FormFieldOrGroupSerialized,
  lock: OptionLock,
): FormFieldOrGroupSerialized {
  if (!("component" in entry) || entry.id !== lock.fieldId) return entry;
  return { ...entry, component: lockItems(entry.component, lock) };
}

function locksFor(capabilities: SidecarCapabilities): OptionLock[] {
  const locks: OptionLock[] = [];
  const providers = capabilities.providers ?? {};
  const codex = Object.hasOwn(providers, CODEX_PROVIDER)
    ? providers[CODEX_PROVIDER]
    : undefined;
  if (codex !== undefined && !codex.available) {
    locks.push({
      fieldId: "provider",
      value: CODEX_PROVIDER,
      reason: reasonOf(codex),
    });
  }
  return locks;
}

/**
 * The model whose efforts the form offers: the chosen one, else the catalog's
 * default, which is what a turn runs on while none is chosen.
 */
function modelOfEfforts(
  capabilities: SidecarCapabilities,
): CodexModel | undefined {
  const models = capabilities.codexModels ?? [];
  return (
    models.find((model) => model.id === capabilities.codexModel) ??
    models.find((model) => model.isDefault)
  );
}

function withItems(
  entry: FormFieldOrGroupSerialized,
  fieldId: string,
  items: readonly SelectItem[],
): FormFieldOrGroupSerialized {
  if (!("component" in entry) || entry.id !== fieldId) return entry;
  const options = entry.component.options ?? {};
  return {
    ...entry,
    component: { ...entry.component, options: { ...options, items } },
  };
}

interface SelectItem {
  value: string;
  label: string;
  description: string;
}

/** Each model of the catalog, named and described as the catalog does. */
function modelItems(capabilities: SidecarCapabilities): SelectItem[] {
  return (capabilities.codexModels ?? []).map((model) => ({
    value: model.id,
    label: model.displayName,
    description: model.description,
  }));
}

/** Each effort the model accepts, by its id, with the catalog's description. */
function effortItems(capabilities: SidecarCapabilities): SelectItem[] {
  return (modelOfEfforts(capabilities)?.efforts ?? []).map((entry) => ({
    value: entry.effort,
    label: entry.effort,
    description: entry.description,
  }));
}

/** The Codex model and effort choices, which only the sidecar's catalog knows. */
function withCodexChoices(
  entry: FormFieldOrGroupSerialized,
  capabilities: SidecarCapabilities,
): FormFieldOrGroupSerialized {
  return withItems(
    withItems(entry, "codexModel", modelItems(capabilities)),
    "codexEffort",
    effortItems(capabilities),
  );
}

const DEFAULT_VALUE: z.ZodType<DefaultValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(DEFAULT_VALUE),
  ]),
);

function offerDefault(
  field: FormFieldSerialized,
  defaults: SettingsBody,
): FormFieldSerialized {
  if (!Object.hasOwn(defaults, field.id)) return field;
  const parsed = DEFAULT_VALUE.safeParse(defaults[field.id]);
  if (!parsed.success) return field;
  return { ...field, defaultValue: parsed.data, offersDefault: true };
}

/** Each field the sidecar has a default for offers it ("Use default"). */
function withDefaults(
  entry: FormFieldOrGroupSerialized,
  defaults: SettingsBody,
): FormFieldOrGroupSerialized {
  if (!("fields" in entry)) return offerDefault(entry, defaults);
  return {
    ...entry,
    fields: entry.fields.map((field) => offerDefault(field, defaults)),
  };
}

/**
 * The form with nothing to read, save or show: the sidecar that holds the
 * settings never starts, and the status banner above says so.
 */
function withoutSettings(options: FormPropsSerialized): FormPropsSerialized {
  const { fetchUrl: _fetchUrl, submitUrl: _submitUrl, ...rest } = options;
  return { ...rest, saveMode: "none", fields: [], sections: [] };
}

/**
 * Per request, from the sidecar's settings: each field offers the sidecar's
 * default, the agent choice this install cannot run is shown disabled, saying
 * why (Codex not set up), and the Codex model and effort offer what Codex's own
 * catalog lists. Where the sidecar is turned off, the form is
 * served empty, so the page shows the offline banner and no failed load.
 */
export async function applySidecarSettings(
  _permissions: Set<string>,
  options: FormPropsSerialized,
): Promise<FormPropsSerialized> {
  if (await isSidecarDisabled()) return withoutSettings(options);
  const capabilities = await readSidecar(
    SETTINGS_PATH,
    CAPABILITIES_ANSWER,
    {},
  );
  const defaults = asFormValues(capabilities.defaults ?? {});
  const locks = locksFor(capabilities);
  const fields = options.fields.map((entry) =>
    locks.reduce(
      (current, lock) => lockField(current, lock),
      withCodexChoices(withDefaults(entry, defaults), capabilities),
    ),
  );
  return { ...options, fields };
}
