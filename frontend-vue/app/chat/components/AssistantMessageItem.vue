<script setup lang="ts">
import { useChatI18n } from "../composables/useChatI18n";
import type { AssistantMessage } from "../types/conversation";
import { formatTimeOfDay } from "../utils/format";
import MarkdownContent from "./MarkdownContent.vue";

interface Props {
	message: AssistantMessage;
	/** True while the answer is still arriving. */
	isStreaming: boolean;
	/** True while this answer is the one just copied. */
	isCopied: boolean;
}

interface Emits {
	copy: [];
}

defineProps<Props>();
const emit = defineEmits<Emits>();
const { t, locale } = useChatI18n();
</script>

<template>
	<li class="cb-ai" data-role="assistant">
		<MarkdownContent
			class="message-bubble message-bubble-assistant cb-md"
			copy-code
			:content="message.content"
			:is-streaming="isStreaming"
		/>
		<div v-if="!isStreaming" class="cb-ai__actions">
			<UButton
				size="xs"
				color="neutral"
				variant="ghost"
				:square="!isCopied"
				:icon="isCopied ? 'i-ph-check' : 'i-ph-copy'"
				:label="isCopied ? t('dms_assistant.common.copied') : undefined"
				:aria-label="
					t(
						isCopied
							? 'dms_assistant.common.copied'
							: 'dms_assistant.panel.copy_answer',
					)
				"
				:title="
					t(
						isCopied
							? 'dms_assistant.common.copied'
							: 'dms_assistant.panel.copy_answer',
					)
				"
				@click="emit('copy')"
			/>
			<span class="cb-ai__meta">
				{{ formatTimeOfDay(message.timestampMs, locale) }}
			</span>
		</div>
	</li>
</template>

<style scoped>
.message-bubble-assistant {
	margin: 0;
	color: var(--ui-text-toned);
	font-size: var(--text-sm);
	line-height: var(--leading-relaxed);
	overflow-wrap: anywhere;
}

.cb-ai__actions {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 0.5);
	margin-top: calc(var(--spacing) * -1);
	color: var(--ui-text-dimmed);
	opacity: 0;
	transition: opacity 120ms;
}

.cb-ai:hover .cb-ai__actions,
.cb-ai__actions:focus-within {
	opacity: 1;
}

@media (hover: none) {
	.cb-ai__actions {
		opacity: 1;
	}
}

.cb-ai__meta {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}
</style>
