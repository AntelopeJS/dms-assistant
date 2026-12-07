/**
 * @fileoverview What the DMS says of the signed-in user's assistant access
 * (the backend's `GET /ai/access`), and how the chat words it.
 */
import { z } from "zod";
import type { Translate } from "../composables/useChatI18n";
import type { ProviderStatus } from "../types/settings";

const ACCESS_SCHEMA = z.object({
	read: z.union([z.literal(false), z.enum(["structure", "data"])]),
	act: z.boolean(),
	subscription: z.enum(["member", "server", "machine"]),
	provider: z.string().optional(),
	linked: z.boolean(),
	configured: z.boolean(),
	production: z.boolean(),
	isOwner: z.boolean(),
	myAgentsPath: z.string().optional(),
});

/** The access of the signed-in user, as the DMS reports it. */
export type AssistantAccess = z.infer<typeof ACCESS_SCHEMA>;

/** The access an answer holds, `null` when it is not one. */
export function parseAssistantAccess(value: unknown): AssistantAccess | null {
	const parsed = ACCESS_SCHEMA.safeParse(value);
	return parsed.success ? parsed.data : null;
}

const NATIVE_PROVIDER_KEYS: ReadonlyMap<string, string> = new Map([
	["claude", "dms_assistant.panel.access.provider_claude"],
	["codex", "dms_assistant.panel.access.provider_codex"],
]);

function providerName(
	t: Translate,
	providers: readonly ProviderStatus[],
	provider: string | undefined,
): string {
	if (provider === undefined)
		return t("dms_assistant.panel.access.provider_unknown");
	const nativeKey = NATIVE_PROVIDER_KEYS.get(provider);
	if (nativeKey !== undefined) return t(nativeKey);
	return providers.find((item) => item.name === provider)?.label ?? provider;
}

function subscriptionText(
	t: Translate,
	providers: readonly ProviderStatus[],
	access: AssistantAccess,
): string {
	if (access.subscription === "member" && !access.linked)
		return t("dms_assistant.panel.access.not_linked");
	return t(`dms_assistant.panel.access.subscription_${access.subscription}`, {
		provider: providerName(t, providers, access.provider),
	});
}

/** The header's line: what the assistant reads, whether it acts, and whose subscription runs it. */
export function accessLine(
	t: Translate,
	providers: readonly ProviderStatus[],
	access: AssistantAccess,
): string {
	return t("dms_assistant.panel.access.line", {
		read: t(
			`dms_assistant.panel.access.read_${access.read === false ? "off" : access.read}`,
		),
		actions: t(
			`dms_assistant.panel.access.actions_${access.act ? "on" : "off"}`,
		),
		subscription: subscriptionText(t, providers, access),
	});
}

/** The page the line links to: production only, and only when the DMS names it. */
export function accessLinkPath(access: AssistantAccess): string | null {
	if (!access.production) return null;
	return access.myAgentsPath === undefined || access.myAgentsPath === ""
		? null
		: access.myAgentsPath;
}

/** Why the chat cannot be used, when the access says so. */
export type AccessBlock =
	"not_configured_owner" | "not_available" | "link_subscription";

/**
 * What stops the chat from being used, `null` when nothing does. A server
 * the owner never configured stops everyone; a member who linked no
 * subscription is stopped on their own.
 */
export function accessBlock(
	access: AssistantAccess | null,
): AccessBlock | null {
	if (access === null) return null;
	if (access.production && !access.configured)
		return access.isOwner ? "not_configured_owner" : "not_available";
	if (access.subscription === "member" && !access.linked)
		return "link_subscription";
	return null;
}
