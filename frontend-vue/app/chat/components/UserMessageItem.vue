<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { MessageAttachment, UserMessage } from "../types/conversation";
import { formatBytes, isInlineImage } from "../utils/attachments";
import { formatTimeOfDay } from "../utils/format";

const props = defineProps<{ message: UserMessage }>();
const { locale } = useChatI18n();

const attachments = computed<MessageAttachment[]>(
	() => props.message.attachments ?? [],
);

const meta = computed<string>(() => {
	const time = formatTimeOfDay(props.message.timestampMs, locale.value);
	return props.message.pagePath
		? `${props.message.pagePath.replace(/^\/+/, "")} · ${time}`
		: time;
});
</script>

<template>
	<li data-role="user">
		<p v-if="message.content" class="message-bubble cb-user__bubble">
			{{ message.content }}
		</p>
		<ul v-if="attachments.length > 0" class="cb-user__files">
			<li v-for="(att, index) in attachments" :key="index" class="cb-att">
				<img
					v-if="isInlineImage(att.mimeType) && att.dataUrl"
					:src="att.dataUrl"
					:alt="att.name"
					class="cb-att__thumb"
				/>
				<template v-else>
					<UIcon name="i-ph-file" class="cb-att__icon" />
					<span class="cb-att__name">{{ att.name }}</span>
					<span class="cb-att__size">{{ formatBytes(att.size) }}</span>
				</template>
			</li>
		</ul>
		<span class="cb-user__meta">
			<UIcon v-if="message.pagePath" name="i-ph-browser" />
			{{ meta }}
		</span>
	</li>
</template>

<style scoped>
.cb-user__bubble {
	margin: 0;
	padding: calc(var(--spacing) * 2.25) calc(var(--spacing) * 3);
	border: var(--border-width-thin) solid var(--ui-border);
	border-radius: var(--radius-xl) var(--radius-xl) var(--radius-sm)
		var(--radius-xl);
	background: var(--ui-bg-accented);
	color: var(--ui-text-highlighted);
	font-size: var(--text-sm);
	line-height: var(--leading-normal);
	overflow-wrap: anywhere;
	white-space: pre-wrap;
}

.cb-user__meta {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}

.cb-user__files {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: calc(var(--spacing) * 1.5);
	margin: 0;
	padding: 0;
	list-style: none;
}

.cb-att {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	max-width: calc(var(--spacing) * 55);
	padding: calc(var(--spacing) * 1) calc(var(--spacing) * 2);
	border: var(--dms-card-border-width) solid var(--ui-border);
	border-radius: var(--dms-radius-card);
	background: var(--dms-surface-card);
	font-size: var(--text-xs);
	color: var(--ui-text-toned);
}

.cb-att:has(.cb-att__thumb) {
	padding: 0;
	overflow: hidden;
}

.cb-att__thumb {
	max-width: calc(var(--spacing) * 45);
	max-height: calc(var(--spacing) * 45);
	object-fit: contain;
}

.cb-att__icon {
	width: calc(var(--spacing) * 3.5);
	height: calc(var(--spacing) * 3.5);
	color: var(--ui-text-muted);
}

.cb-att__name {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.cb-att__size {
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}
</style>
