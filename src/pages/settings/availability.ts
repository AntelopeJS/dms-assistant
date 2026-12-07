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
import { pagesEnvironment } from "../environment";
import { isJsonBody, type JsonBody, readSidecar } from "../../sidecar";
import { agentEntry } from "../../vocabulary";
import { withLocks } from "./locks";
import { ACP_AGENT_DESCRIPTION, settingsText } from "./options";

const SETTINGS_PATH = "/settings";

/** What the sidecar says of one provider: whether it can run, and what to call it. */
interface ProviderStatus {
  available: boolean;
  reason?: string;
  code?: string;
  /** The product name of an ACP agent, shown as it is in every language. */
  label?: string;
  tier?: string;
}

/**
 * The reason a provider cannot be picked: Codex's has its own translated key,
 * and every other is the sentence the sidecar words from the provider's entry.
 */
function reasonOf(status: ProviderStatus): string {
  if (status.code === "codex_not_signed_in") {
    return settingsText("provider", "codex_not_signed_in");
  }
  return status.reason ?? settingsText("provider", "unavailable");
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
  providers?: Record<string, ProviderStatus | undefined>;
  /** The models Codex offers, read from its own catalog; none where it cannot run. */
  codexModels?: CodexModel[];
  /** The model of Codex's catalog the settings hold, if one is chosen. */
  codexModel?: string | null;
  /** The sidecar's `DEFAULT_SETTINGS`: the one source of the module defaults. */
  defaults?: SettingsBody;
  /** The settings the project's config sets, which cannot be changed here. */
  lockedKeys?: string[];
}

const JSON_ANSWER = z.custom<JsonBody>(isJsonBody);

const OPTIONAL_TEXT = z.string().optional().catch(undefined);

const PROVIDER_STATUS_ANSWER = z.looseObject({
  available: z.boolean(),
  reason: OPTIONAL_TEXT,
  code: OPTIONAL_TEXT,
  label: OPTIONAL_TEXT,
  tier: OPTIONAL_TEXT,
});

const CAPABILITIES_ANSWER: z.ZodType<SidecarCapabilities> = z.looseObject({
  providers: z.record(z.string(), PROVIDER_STATUS_ANSWER.optional()).optional(),
  defaults: z.record(z.string(), JSON_ANSWER).optional(),
  lockedKeys: z.array(z.string()).optional().catch(undefined),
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

const DECLARED_ITEM = z.looseObject({ value: z.string() });

type DeclaredItem = z.infer<typeof DECLARED_ITEM>;

const OPTIONS_WITH_ITEMS = z.looseObject({
  items: z.array(DECLARED_ITEM).optional(),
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

/** The agent choices this install cannot run, each turned off with why. */
function locksFor(capabilities: SidecarCapabilities): OptionLock[] {
  return Object.entries(capabilities.providers ?? {}).flatMap(
    ([name, status]) =>
      status === undefined || status.available
        ? []
        : [
            {
              fieldId: PROVIDER_FIELD_ID,
              value: name,
              reason: reasonOf(status),
            },
          ],
  );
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
  items: readonly (SelectItem | DeclaredItem)[],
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
  icon?: string;
}

const PROVIDER_FIELD_ID = "provider";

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

/**
 * The ACP agents the sidecar lists, after the native choices the form declares:
 * each with its own label as text, the one description they share, and the
 * icon every agent the module does not name falls back to.
 */
function withAgentChoices(
  entry: FormFieldOrGroupSerialized,
  capabilities: SidecarCapabilities,
): FormFieldOrGroupSerialized {
  if (!("component" in entry) || entry.id !== PROVIDER_FIELD_ID) return entry;
  const declared = OPTIONS_WITH_ITEMS.safeParse(entry.component.options ?? {});
  const items = declared.success ? (declared.data.items ?? []) : [];
  const known = new Set(items.map((item) => item.value));
  const agents = acpAgents(capabilities).flatMap(
    ({ name, label }): SelectItem[] =>
      known.has(name)
        ? []
        : [
            {
              value: name,
              label,
              description: ACP_AGENT_DESCRIPTION,
              icon: agentEntry(name).icon,
            },
          ],
  );
  return withItems(entry, PROVIDER_FIELD_ID, [...items, ...agents]);
}

interface AcpAgent {
  name: string;
  label: string;
}

/** The ACP agents the sidecar lists, in its order. */
function acpAgents(capabilities: SidecarCapabilities): AcpAgent[] {
  return Object.entries(capabilities.providers ?? {}).flatMap(
    ([name, status]) =>
      status === undefined || status.tier === "native"
        ? []
        : [{ name, label: status.label ?? name }],
  );
}

const PROVIDER_VALUES = z.object({
  properties: z.object({
    [PROVIDER_FIELD_ID]: z.object({
      type: z.literal("string"),
      enum: z.array(z.string()),
    }),
  }),
});

/**
 * The form's schema accepting every ACP agent the field offers: the declared
 * select pins the provider to the native values, and the form refuses a value
 * its schema does not list before it saves.
 */
function withAgentValues(
  schema: FormPropsSerialized["schema"],
  capabilities: SidecarCapabilities,
): FormPropsSerialized["schema"] {
  const declared = PROVIDER_VALUES.safeParse(schema);
  if (!declared.success) return schema;
  const provider = declared.data.properties[PROVIDER_FIELD_ID];
  const added = acpAgents(capabilities)
    .map(({ name }) => name)
    .filter((name) => !provider.enum.includes(name));
  return {
    ...schema,
    properties: {
      ...schema?.properties,
      [PROVIDER_FIELD_ID]: { ...provider, enum: [...provider.enum, ...added] },
    },
  };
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

/** In production only the native agents exist: the second tier is a development choice, so none of it is listed, not even disabled. */
function withoutAgentsOfProduction(
  capabilities: SidecarCapabilities,
): SidecarCapabilities {
  if (pagesEnvironment().development || capabilities.providers === undefined) {
    return capabilities;
  }
  return {
    ...capabilities,
    providers: Object.fromEntries(
      Object.entries(capabilities.providers).filter(
        ([, status]) => status?.tier === "native",
      ),
    ),
  };
}

/**
 * Per request, from the sidecar's settings: each field offers the sidecar's
 * default, the agent choice this install cannot run is shown disabled, saying
 * why (Codex not set up), the Codex model and effort offer what Codex's own
 * catalog lists, and the settings the project's config sets are shown, not edited. Where the sidecar is turned off, the form is
 * served empty, so the page shows the offline banner and no failed load.
 */
export async function applySidecarSettings(
  _permissions: Set<string>,
  options: FormPropsSerialized,
): Promise<FormPropsSerialized> {
  if (isSidecarDisabled()) return withoutSettings(options);
  const capabilities = withoutAgentsOfProduction(
    await readSidecar(SETTINGS_PATH, CAPABILITIES_ANSWER, {}),
  );
  const defaults = asFormValues(capabilities.defaults ?? {});
  const locks = locksFor(capabilities);
  const lockedKeys = new Set(capabilities.lockedKeys);
  const fields = options.fields.map((entry) =>
    withLocks(
      locks.reduce(
        (current, lock) => lockField(current, lock),
        withAgentChoices(
          withCodexChoices(withDefaults(entry, defaults), capabilities),
          capabilities,
        ),
      ),
      lockedKeys,
    ),
  );
  return {
    ...options,
    fields,
    schema: withAgentValues(options.schema, capabilities),
  };
}
