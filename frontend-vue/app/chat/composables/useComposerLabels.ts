import { computed, type Ref } from "vue";
import { accessBlock, type AssistantAccess } from "../utils/access";
import { composerPlaceholderKey } from "../utils/composer-placeholder";
import { composerUsageLabel } from "../utils/composer-usage";
import type { TokenTally } from "../utils/token-tally";
import type { Translate } from "./useChatI18n";

/** What the composer's two lines read from the chat. */
interface ComposerLabelSources {
	isConnected: Ref<boolean>;
	isRunning: Ref<boolean>;
	isBuilder: Ref<boolean>;
	hasQuestion: Ref<boolean>;
	isNew: Ref<boolean>;
	usage: Ref<TokenTally | null>;
	access: () => AssistantAccess | null;
}

/** The composer's usage line and placeholder, and whether the DMS blocks the assistant for this user. */
export function useComposerLabels(t: Translate, sources: ComposerLabelSources) {
	const isUnavailable = computed(() => accessBlock(sources.access()) !== null);
	const usageLabel = computed(() =>
		composerUsageLabel(t, {
			isConnected: sources.isConnected.value,
			usage: sources.usage.value,
			isNew: sources.isNew.value,
		}),
	);
	const placeholder = computed(() =>
		t(
			composerPlaceholderKey({
				isConnected: sources.isConnected.value,
				hasQuestion: sources.hasQuestion.value,
				isRunning: sources.isRunning.value,
				isBuilder: sources.isBuilder.value,
				isUnavailable: isUnavailable.value,
			}),
		),
	);
	return { usageLabel, placeholder, isUnavailable };
}
