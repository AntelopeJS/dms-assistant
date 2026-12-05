import type { Translate } from "../../chat/composables/useChatI18n";
import { findProvider } from "../../chat/utils/providers";
import type {
	LoginSource,
	ProviderLogin,
	ProviderName,
	ProviderStatus,
} from "../../onboarding/contract";

/** A login the sidecar found, working or not. */
export type FoundLogin = Extract<
	ProviderLogin,
	{ status: "signed-in" | "expired" }
>;

/** The login the sidecar found, if any: signed out and unchecked ones found none. */
export function foundLogin(
	login: ProviderLogin | undefined,
): FoundLogin | undefined {
	return login?.status === "signed-in" || login?.status === "expired"
		? login
		: undefined;
}

/** The provider as the onboarding names it: `codex` is Codex, an ACP agent its sidecar label. */
export function providerName(
	provider: ProviderName,
	providers: readonly ProviderStatus[],
): string {
	switch (provider) {
		case "claude":
			return "Claude";
		case "codex":
			return "Codex";
		default:
			return findProvider(providers, provider)?.label ?? provider;
	}
}

/** The account a provider's subscription belongs to. */
function accountName(
	provider: ProviderName,
	providers: readonly ProviderStatus[],
): string {
	return provider === "codex" ? "ChatGPT" : providerName(provider, providers);
}

function sourceKey(source: LoginSource): string {
	switch (source) {
		case "env":
			return "dms_assistant.views.onboarding.login.source_env";
		case "saved":
			return "dms_assistant.views.onboarding.login.source_saved";
		case "claude-cli":
			return "dms_assistant.views.onboarding.login.source_claude_cli";
		case "chatgpt":
			return "dms_assistant.views.onboarding.login.source_chatgpt";
		case "agent-cli":
			return "dms_assistant.views.onboarding.login.source_agent_cli";
	}
}

/** A plan as the sidecar spells it, as a person reads it: `max` is Max. */
export function planName(plan: string | undefined): string | undefined {
	const words = plan?.replace(/[_-]+/g, " ").trim();
	if (!words) return undefined;
	return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** "Claude · Max": the provider, with its plan when the login names one. */
export function loginTitle(
	t: Translate,
	provider: ProviderName,
	providers: readonly ProviderStatus[],
	login: FoundLogin,
): string {
	const plan = login.status === "signed-in" ? planName(login.plan) : undefined;
	const name = providerName(provider, providers);
	return plan === undefined
		? name
		: t("dms_assistant.views.onboarding.login.with_plan", { name, plan });
}

/** "owner@example.com · found in ~/.claude": who, and where the login comes from. */
export function loginDetail(t: Translate, login: FoundLogin): string {
	const source = t(sourceKey(login.source));
	return login.email === undefined
		? source
		: t("dms_assistant.views.onboarding.login.detail", {
				email: login.email,
				source,
			});
}

/** Where the login comes from, as a sentence ends with it. */
export function sourceText(t: Translate, source: LoginSource): string {
	return t(sourceKey(source));
}

/** "Claude Max · owner@example.com": the account the assistant now runs on. */
export function accountSummary(
	provider: ProviderName,
	providers: readonly ProviderStatus[],
	login: { email?: string; plan?: string },
): string {
	const name = [accountName(provider, providers), planName(login.plan)]
		.filter((part) => part !== undefined)
		.join(" ");
	return login.email === undefined ? name : `${name} · ${login.email}`;
}
