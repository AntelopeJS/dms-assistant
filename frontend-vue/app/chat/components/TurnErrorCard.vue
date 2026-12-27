<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import { useCopyFeedback } from "../composables/useCopyFeedback";
import type { ErrorMessage } from "../types/conversation";

interface Props {
	error: ErrorMessage;
	/** Retry is offered on the last error only, and not while a turn runs. */
	canRetry: boolean;
}

interface Emits {
	retry: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const { copiedId, copy } = useCopyFeedback();
const isCopied = computed(() => copiedId.value === props.error.id);

const text = computed(() =>
	props.error.contentKey === undefined
		? props.error.content
		: t(props.error.contentKey),
);

const title = computed(() => {
	if (props.error.changeSetId !== undefined)
		return t("dms_assistant.panel.errors.change_set_title");
	return t(
		props.error.isLocal === true
			? "dms_assistant.panel.errors.local_title"
			: "dms_assistant.panel.errors.turn_title",
	);
});

function copyDetails(): Promise<void> {
	const details = `${title.value} ${text.value}\n${new Date(props.error.timestampMs).toISOString()}`;
	return copy(details, props.error.id);
}
</script>

<template>
	<div class="cb-error message-bubble-error" role="alert">
		<UIcon name="i-ph-warning-circle" class="cb-error__icon" />
		<div class="cb-error__body">
			<b>{{ title }}</b>
			<span class="error-text">{{ text }}</span>
			<div class="cb-error__row">
				<UButton
					v-if="canRetry && error.isRetryable"
					size="xs"
					color="neutral"
					variant="outline"
					icon="i-ph-arrows-clockwise"
					:label="t('dms_assistant.panel.errors.retry_turn')"
					@click="emit('retry')"
				/>
				<UButton
					v-if="error.isLocal !== true"
					size="xs"
					color="neutral"
					variant="ghost"
					:icon="isCopied ? 'i-ph-check' : 'i-ph-copy'"
					:label="
						t(
							isCopied
								? 'dms_assistant.common.copied'
								: 'dms_assistant.panel.errors.copy_details',
						)
					"
					@click="copyDetails"
				/>
			</div>
		</div>
	</div>
</template>

<style scoped>
.cb-error {
	display: flex;
	gap: calc(var(--spacing) * 2.5);
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3);
	border: var(--border-width-thin) solid var(--dms-error-line);
	border-radius: var(--radius-lg);
	background: var(--dms-error-tint);
	font-size: var(--text-xs);
	line-height: var(--leading-normal);
	color: var(--ui-text-toned);
}

.cb-error__icon {
	width: calc(var(--spacing) * 4);
	height: calc(var(--spacing) * 4);
	flex: none;
	margin-top: 1px;
	color: var(--ui-error);
}

.cb-error__body {
	flex: 1;
	min-width: 0;
	overflow-wrap: anywhere;
}

.cb-error__body b {
	margin-right: calc(var(--spacing) * 1);
	font-weight: var(--font-weight-semibold);
	color: var(--ui-text-highlighted);
}

.cb-error__row {
	display: flex;
	flex-wrap: wrap;
	gap: calc(var(--spacing) * 1.5);
	margin-top: calc(var(--spacing) * 2);
}

.cb-error__row:empty {
	display: none;
}
</style>
