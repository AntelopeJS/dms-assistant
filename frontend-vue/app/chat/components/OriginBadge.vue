<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { ConversationOrigin } from "../types/conversation";

interface Props {
	/** The saved prompt the conversation runs, and whether its schedule started it. */
	origin: ConversationOrigin;
}

const props = defineProps<Props>();
const { t } = useChatI18n();

const isScheduled = computed(() => props.origin.kind === "scheduled");
const label = computed(() =>
	t(
		isScheduled.value
			? "dms_assistant.panel.origin.scheduled"
			: "dms_assistant.panel.origin.saved",
	),
);
</script>

<template>
	<span
		class="origin-badge"
		:data-kind="origin.kind"
		:title="t('dms_assistant.panel.origin.title', { name: origin.promptName })"
	>
		<UIcon
			:name="isScheduled ? 'i-ph-clock-clockwise' : 'i-ph-bookmark-simple'"
			class="origin-badge__icon"
		/>
		<span class="origin-badge__kind">{{ label }}</span>
		<span class="origin-badge__name">{{ origin.promptName }}</span>
	</span>
</template>

<style scoped>
.origin-badge {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1);
	min-width: 0;
	max-width: 100%;
	padding: 1px calc(var(--spacing) * 1.5);
	border: var(--border-width-thin) solid var(--dms-assistant-line);
	border-radius: var(--radius-3xl);
	background: var(--dms-assistant-tint);
	font-size: var(--text-2xs);
	font-weight: var(--font-weight-semibold);
	line-height: calc(var(--spacing) * 4);
	color: var(--ui-text-toned);
	white-space: nowrap;
}

.origin-badge__icon {
	width: calc(var(--spacing) * 2.75);
	height: calc(var(--spacing) * 2.75);
	flex: none;
	color: var(--ui-assistant);
}

.origin-badge__kind {
	flex: none;
	color: var(--ui-assistant);
}

.origin-badge__name {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
}
</style>
