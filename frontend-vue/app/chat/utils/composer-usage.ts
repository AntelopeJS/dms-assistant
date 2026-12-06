import type { Translate } from "../composables/useChatI18n";
import { formatTokens } from "./format";
import type { TokenTally } from "./token-tally";

/** What the composer's usage line depends on. */
export interface ComposerUsageState {
	isConnected: boolean;
	usage: TokenTally | null;
	isNew: boolean;
}

/**
 * The composer's usage line: the conversation's tokens, the cached ones apart,
 * or what stands in for them offline and before the first turn.
 */
export function composerUsageLabel(
	t: Translate,
	state: ComposerUsageState,
): string {
	if (!state.isConnected)
		return t("dms_assistant.panel.composer.usage_offline");
	const usage = state.usage;
	if (usage === null || usage.newTokens + usage.cacheReadTokens === 0)
		return state.isNew ? t("dms_assistant.panel.composer.usage_new") : "";
	const count = formatTokens(usage.newTokens);
	if (usage.cacheReadTokens === 0)
		return t("dms_assistant.panel.composer.usage", { count });
	return t("dms_assistant.panel.composer.usage_cached", {
		count,
		cached: formatTokens(usage.cacheReadTokens),
	});
}
