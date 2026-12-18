<script setup lang="ts">
import { computed, ref } from "vue";
import { TODO_STATUS } from "../constants/conversation";
import { useChatI18n } from "../composables/useChatI18n";
import type { TodoItem } from "../utils/todos";

interface Props {
	todos: TodoItem[];
	isRunning: boolean;
}

const props = defineProps<Props>();
const { t } = useChatI18n();

const PERCENT = 100;

const isOpen = ref(true);

const doneCount = computed(
	() =>
		props.todos.filter((todo) => todo.status === TODO_STATUS.COMPLETED).length,
);
const active = computed(() =>
	props.todos.find((todo) => todo.status === TODO_STATUS.IN_PROGRESS),
);
const progress = computed(() =>
	props.todos.length === 0
		? 0
		: Math.round((doneCount.value / props.todos.length) * PERCENT),
);
const currentLabel = computed(() => active.value?.activeForm ?? "");
</script>

<template>
	<section class="cb-steps" :aria-label="t('dms_assistant.panel.steps.title')">
		<DmsRowButton
			class="cb-steps__head"
			:aria-expanded="isOpen"
			@click="isOpen = !isOpen"
		>
			<UIcon name="i-ph-list-checks" class="cb-steps__icon" />
			<b>{{ t("dms_assistant.panel.steps.title") }}</b>
			<span class="cb-steps__current">{{ currentLabel }}</span>
			<span class="cb-steps__num">{{ doneCount }}/{{ todos.length }}</span>
			<UIcon
				:name="isOpen ? 'i-ph-caret-down' : 'i-ph-caret-up'"
				class="cb-steps__caret"
			/>
		</DmsRowButton>
		<div class="cb-steps__bar"><span :style="{ width: `${progress}%` }" /></div>
		<ol v-if="isOpen" class="cb-steps__list">
			<li
				v-for="(todo, index) in todos"
				:key="index"
				class="cb-step"
				:class="{
					'is-done': todo.status === 'completed',
					'is-active': todo.status === 'in_progress',
				}"
			>
				<UIcon v-if="todo.status === 'completed'" name="i-ph-check-circle" />
				<span
					v-else-if="todo.status === 'in_progress' && isRunning"
					class="spin-ai rounded-pill"
				/>
				<span v-else class="cb-step__ring rounded-pill" />
				{{ todo.status === "in_progress" ? todo.activeForm : todo.content }}
			</li>
		</ol>
	</section>
</template>

<style scoped>
.cb-steps {
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3.5)
		calc(var(--spacing) * 2);
	border-bottom: var(--border-width-thin) solid var(--ui-border-muted);
}

.cb-steps__head {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2);
	width: 100%;
	padding: 0;
	border: 0;
	border-radius: 0;
	background: transparent;
	color: inherit;
	font: inherit;
	font-size: var(--text-xs);
	text-align: left;
	cursor: pointer;
}

.cb-steps__icon {
	width: calc(var(--spacing) * 3.75);
	height: calc(var(--spacing) * 3.75);
	color: var(--ui-assistant);
}

.cb-steps__head b {
	font-weight: var(--font-weight-semibold);
}

.cb-steps__current {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	color: var(--ui-text-muted);
}

.cb-steps__num {
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}

.cb-steps__caret {
	width: calc(var(--spacing) * 3.25);
	height: calc(var(--spacing) * 3.25);
	color: var(--ui-text-dimmed);
}

.cb-steps__bar {
	height: calc(var(--spacing) * 0.75);
	margin: calc(var(--spacing) * 2) 0 calc(var(--spacing) * 1.5);
	border-radius: var(--radius-xs);
	background: var(--ui-bg-accented);
	overflow: hidden;
}

.cb-steps__bar span {
	display: block;
	height: 100%;
	background: var(--ui-assistant);
	transition: width 240ms ease;
}

.cb-steps__list {
	max-height: calc(var(--spacing) * 33);
	margin: 0;
	padding: 0;
	overflow: auto;
	list-style: none;
}

.cb-step {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2);
	min-height: calc(var(--spacing) * 6);
	font-size: var(--text-xs);
	color: var(--ui-text-toned);
}

.cb-step > :first-child {
	flex: none;
}

.cb-step.is-done {
	color: var(--ui-text-dimmed);
	text-decoration: line-through;
	text-decoration-color: var(--ui-border-accented);
}

.cb-step.is-done > :first-child {
	color: var(--ui-success);
}

.cb-step.is-active {
	font-weight: var(--font-weight-semibold);
	color: var(--ui-text-highlighted);
}

.cb-step__ring {
	width: calc(var(--spacing) * 3);
	height: calc(var(--spacing) * 3);
	border: calc(var(--border-width-thin) * 1.5) solid var(--ui-border-accented);
}
</style>
