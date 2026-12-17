<script setup lang="ts">
import { useChatI18n } from "../composables/useChatI18n";
import type { QuestionAnswerRecord } from "../types/protocol";

interface Props {
	answers: QuestionAnswerRecord[];
}

defineProps<Props>();
const { t } = useChatI18n();
</script>

<template>
	<div class="cb-answers">
		<span class="cb-answers__who">
			✦ {{ t("dms_assistant.panel.questions.asked") }}
		</span>
		<div class="cb-answers__card">
			<template v-for="(record, index) in answers" :key="index">
				<div class="cb-answers__q">{{ record.question }}</div>
				<div class="cb-answers__a">
					<template v-if="record.skipped">
						<UIcon name="i-ph-arrow-bend-down-right" />
						<span>{{ t("dms_assistant.panel.questions.skipped_record") }}</span>
					</template>
					<template v-else-if="record.isCustom">
						<UIcon name="i-ph-chat-circle-dots" />
						<b>“{{ record.answer }}”</b>
						<UBadge
							size="sm"
							color="neutral"
							variant="subtle"
							:label="t('dms_assistant.panel.questions.your_words')"
						/>
					</template>
					<template v-else>
						<UIcon name="i-ph-check" />
						<b>{{ record.answer }}</b>
					</template>
				</div>
			</template>
		</div>
	</div>
</template>

<style scoped>
.cb-answers {
	display: grid;
	gap: calc(var(--spacing) * 2);
}

.cb-answers__who {
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	letter-spacing: var(--tracking-widest);
	text-transform: uppercase;
	color: var(--ui-assistant);
}

.cb-answers__card {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3);
	border: var(--border-width-thin) solid var(--dms-assistant-line);
	border-radius: var(--radius-lg);
	background: var(--dms-assistant-tint);
	font-size: var(--text-xs);
}

.cb-answers__q {
	font-size: var(--text-xs);
	color: var(--ui-text-muted);
}

.cb-answers__q:not(:first-child) {
	margin-top: calc(var(--spacing) * 1);
}

.cb-answers__a {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	color: var(--ui-text-toned);
}

.cb-answers__a :deep(svg),
.cb-answers__a .iconify {
	color: var(--ui-assistant);
}

.cb-answers__a b {
	font-weight: var(--font-weight-semibold);
	color: var(--ui-text-highlighted);
}
</style>
