/**
 * @fileoverview The providers the sidecar lists. Claude and Codex are known by
 * name for their own interface; every other one is an ACP agent the dashboard
 * only reads from the statuses, so a new agent needs no change here.
 */
import { z } from "zod";
import type { Translate } from "../composables/useChatI18n";
import type {
	ApprovalMode,
	ConversationModeState,
	NativeProviderName,
	ProviderName,
} from "../types/protocol";
import type {
	DefaultModes,
	ProviderStatus,
	ProviderTier,
	ProviderUnavailableCode,
} from "../types/settings";

/** The name a sidecar that lists no label gives a native provider. */
function nativeLabel(name: NativeProviderName): string {
	return name === "claude" ? "Anthropic (Claude)" : "OpenAI (Codex)";
}

/** What the dashboard assumes before the sidecar has listed its providers. */
export const FALLBACK_PROVIDER_STATUSES: readonly ProviderStatus[] = [
	{
		name: "claude",
		available: true,
		label: nativeLabel("claude"),
		tier: "native",
	},
	{
		name: "codex",
		available: false,
		label: nativeLabel("codex"),
		tier: "native",
	},
];

function isNative(name: ProviderName): name is NativeProviderName {
	return name === "claude" || name === "codex";
}

const UNAVAILABLE_CODES: readonly ProviderUnavailableCode[] = [
	"codex_not_signed_in",
	"acp_not_signed_in",
	"acp_cli_missing",
];

/** A status as the sidecar sends it; an older sidecar sends no label, tier or hint. */
const STATUS_SCHEMA = z.object({
	available: z.boolean(),
	reason: z.string().optional().catch(undefined),
	code: z.enum(UNAVAILABLE_CODES).optional().catch(undefined),
	label: z.string().optional().catch(undefined),
	tier: z.enum(["native", "acp"]).optional().catch(undefined),
	signInCommand: z.string().optional().catch(undefined),
	npmPackage: z.string().optional().catch(undefined),
});

function labelOf(name: ProviderName, label: string | undefined): string {
	if (label !== undefined && label !== "") return label;
	return isNative(name) ? nativeLabel(name) : name;
}

function tierOf(name: ProviderName, tier: ProviderTier | undefined) {
	return tier ?? (isNative(name) ? "native" : "acp");
}

function statusOf(name: ProviderName, value: unknown): ProviderStatus | null {
	const parsed = STATUS_SCHEMA.safeParse(value);
	if (!parsed.success) return null;
	const { label, tier, ...rest } = parsed.data;
	return {
		name,
		...rest,
		label: labelOf(name, label),
		tier: tierOf(name, tier),
	};
}

/**
 * The statuses of the sidecar's `providers` map, in the order it lists them,
 * which is the order the interface lists the providers in. An entry of another
 * shape is left out; a map that is no map reads as the fallback.
 */
export function parseProviderStatuses(value: unknown): ProviderStatus[] {
	const map = z.record(z.string(), z.unknown()).safeParse(value);
	if (!map.success) return [...FALLBACK_PROVIDER_STATUSES];
	return Object.entries(map.data).flatMap(([name, entry]) => {
		const status = statusOf(name, entry);
		return status === null ? [] : [status];
	});
}

/** The status of a provider, if the sidecar lists it. */
export function findProvider(
	providers: readonly ProviderStatus[],
	name: ProviderName,
): ProviderStatus | undefined {
	return providers.find((provider) => provider.name === name);
}

/** The ACP agents the sidecar lists, in its order. */
export function acpProviders(
	providers: readonly ProviderStatus[],
): ProviderStatus[] {
	return providers.filter((provider) => provider.tier === "acp");
}

/** Whether a provider is an ACP agent: no Safe scope, no Plan mode. */
export function isAcpProvider(
	providers: readonly ProviderStatus[],
	name: ProviderName,
): boolean {
	return (
		(findProvider(providers, name)?.tier ?? tierOf(name, undefined)) === "acp"
	);
}

/** How the chat names a provider: its own wording for a native one, the sidecar's label for an ACP agent. */
export function providerDisplayName(
	t: Translate,
	providers: readonly ProviderStatus[],
	name: ProviderName,
): string {
	if (isNative(name)) return t(`dms_assistant.common.agent.${name}`);
	return findProvider(providers, name)?.label ?? name;
}

/** The default approval mode of new chats on a provider. */
export function defaultModeOf(
	modes: DefaultModes,
	providers: readonly ProviderStatus[],
	name: ProviderName,
): ApprovalMode {
	if (isNative(name) && !isAcpProvider(providers, name)) return modes[name];
	return modes.acp;
}

/**
 * The mode and scope a chat on an ACP agent runs under: Plan becomes Ask
 * first and Safe becomes Code, as the sidecar reports them.
 */
export function effectiveModes(
	isAcp: boolean,
	state: ConversationModeState,
): ConversationModeState {
	if (!isAcp) return state;
	return {
		mode: state.mode === "plan" ? "normal" : state.mode,
		generationMode: "vibe",
	};
}
