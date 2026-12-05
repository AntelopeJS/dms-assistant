<script setup lang="ts">
import { computed } from "vue";
import { PLAN_ARG_KEY } from "../constants/conversation";
import { useChatI18n } from "../composables/useChatI18n";
import type { ToolCallMessage } from "../types/conversation";
import { ownMember, toJsonObject, toText } from "../utils/json";
import MarkdownContent from "./MarkdownContent.vue";

interface Props {
	tool: ToolCallMessage;
	/** Only the latest plan of an idle chat can still be run. */
	canRun: boolean;
}

interface Emits {
	run: [];
	edit: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const LIST_ITEM = /^\s*(?:\d+[.)]|[-*+])\s+/;

const plan = computed<string>(
	() => toText(ownMember(toJsonObject(props.tool.args), PLAN_ARG_KEY)) ?? "",
);

const stepCount = computed(
	() => plan.value.split("\n").filter((line) => LIST_ITEM.test(line)).length,
);
</script>

<template>
	<article v-if="plan" class="cb-plan">
		<div class="cb-plan__head">
			<span class="cb-plan__eyebrow">
				{{
					stepCount > 0
						? t(
								"dms_assistant.panel.plan.title_steps",
								{ count: stepCount },
								stepCount,
							)
						: t("dms_assistant.panel.plan.title")
				}}
			</span>
			<span class="cb-plan__note">
				{{ t("dms_assistant.panel.plan.nothing_changed") }}
			</span>
		</div>
		<MarkdownContent class="cb-plan__body cb-md" :content="plan" />
		<div v-if="canRun" class="cb-plan__foot">
			<UButton
				size="xs"
				color="neutral"
				variant="outline"
				:label="t('dms_assistant.panel.plan.edit')"
				@click="emit('edit')"
			/>
			<UButton
				size="xs"
				color="secondary"
				icon="i-ph-play"
				:label="t('dms_assistant.panel.plan.run')"
				@click="emit('run')"
			/>
		</div>
	</article>
</template>

<style scoped>
.cb-plan {
	border: 1px solid var(--ui-border-accented);
	border-radius: var(--radius-lg);
	background: var(--dms-surface-card);
	overflow: hidden;
}

.cb-plan__head {
	display: grid;
	gap: calc(var(--spacing) * 0.75);
	padding: calc(var(--spacing) * 2.75) calc(var(--spacing) * 3)
		calc(var(--spacing) * 2.25);
}

.cb-plan__eyebrow {
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	letter-spacing: var(--tracking-widest);
	text-transform: uppercase;
	color: var(--ui-text-muted);
}

.cb-plan__note {
	font-size: var(--text-xs);
	color: var(--ui-text-dimmed);
}

.cb-plan__body {
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 3)
		calc(var(--spacing) * 2.5);
	border-top: 1px solid var(--ui-border-muted);
	font-size: var(--text-xs);
}

.cb-plan__foot {
	display: flex;
	justify-content: flex-end;
	gap: calc(var(--spacing) * 1.5);
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 2.5)
		calc(var(--spacing) * 2) calc(var(--spacing) * 3);
	border-top: 1px solid var(--ui-border-muted);
	background: var(--dms-bg-muted);
}
</style>
