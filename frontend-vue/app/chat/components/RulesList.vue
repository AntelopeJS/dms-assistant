<script setup lang="ts">
import { useChatI18n } from "../composables/useChatI18n";
import type { ActiveRule } from "../types/protocol";
import { ruleIcon } from "../utils/permission-view";

interface Props {
	rules: ActiveRule[];
}

interface Emits {
	revoke: [ruleId: string];
}

defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();
</script>

<template>
	<div class="cb-rules">
		<span class="cb-rules__title">
			{{ t("dms_assistant.panel.rules.title") }}
		</span>
		<p v-if="rules.length === 0" class="cb-rules__empty">
			{{ t("dms_assistant.panel.rules.empty") }}
		</p>
		<ul v-else class="cb-rules__list">
			<li v-for="rule in rules" :key="rule.id" class="cb-rules__item">
				<UIcon :name="ruleIcon(rule.kind)" class="cb-rules__icon" />
				<span class="cb-rules__label">
					{{
						rule.label ||
						t(`dms_assistant.panel.rules.kind_${rule.kind}`, {
							value: rule.value,
						})
					}}
				</span>
				<UButton
					size="xs"
					color="neutral"
					variant="ghost"
					:label="t('dms_assistant.panel.rules.revoke')"
					@click="emit('revoke', rule.id)"
				/>
			</li>
		</ul>
		<p class="cb-rules__note">{{ t("dms_assistant.panel.rules.note") }}</p>
	</div>
</template>

<style scoped>
.cb-rules {
	display: grid;
	gap: calc(var(--spacing) * 2.5);
	width: calc(var(--spacing) * 80);
	max-width: 100%;
	padding: calc(var(--spacing) * 3);
}

.cb-rules__title {
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	letter-spacing: var(--tracking-widest);
	text-transform: uppercase;
	color: var(--ui-text-muted);
}

.cb-rules__list {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
	margin: 0;
	padding: 0;
	list-style: none;
}

.cb-rules__item {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2);
}

.cb-rules__icon {
	width: calc(var(--spacing) * 3.75);
	height: calc(var(--spacing) * 3.75);
	flex: none;
	color: var(--ui-text-muted);
}

.cb-rules__label {
	flex: 1;
	min-width: 0;
	font-size: var(--text-xs);
	overflow-wrap: anywhere;
}

.cb-rules__empty,
.cb-rules__note {
	margin: 0;
	font-size: var(--text-xs);
	color: var(--ui-text-dimmed);
}
</style>
