<script setup lang="ts">
import { computed } from "vue";
import { launcherLabel } from "../../runtime/assistant-commands";
import { SIDE_PANEL_DOM_ID } from "../../runtime/constants";
import type { LauncherState } from "../../runtime/launcher-state";
import { useChatI18n } from "../composables/useChatI18n";

/**
 * The assistant's rail: one view of whether the panel is open and what the
 * assistant is doing. The window edge and the drawer's edge draw the same
 * button; only where it sits differs.
 */
interface Props {
	isOpen: boolean;
	state: LauncherState;
}

const props = defineProps<Props>();
defineEmits<{ click: [] }>();
const { t } = useChatI18n();

const label = computed(() => launcherLabel(t, props.state));
</script>

<template>
	<DmsRowButton
		class="dms-assistant-rail-button"
		:data-state="props.state"
		:aria-label="label"
		:aria-expanded="props.isOpen"
		:aria-controls="props.isOpen ? SIDE_PANEL_DOM_ID : undefined"
		:title="label"
		@click="$emit('click')"
	>
		<span class="dms-assistant-rail-button__tile" aria-hidden="true">
			<UIcon name="i-ph-sparkle" />
		</span>
		<span
			class="dms-assistant-rail-button__dot rounded-full"
			aria-hidden="true"
		/>
		<span class="dms-assistant-rail-button__name">
			{{ t("dms_assistant.panel.assistant") }}
		</span>
		<UIcon
			:name="
				props.isOpen ? 'i-ph-caret-double-right' : 'i-ph-caret-double-left'
			"
			class="dms-assistant-rail-button__caret"
		/>
	</DmsRowButton>
</template>

<style scoped>
.dms-assistant-rail-button {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: calc(var(--spacing) * 2.5);
	width: 100%;
	height: 100%;
	padding: calc(var(--spacing) * 2.5) 0;
	border: 0;
	border-radius: 0;
	font: inherit;
	background: transparent;
	color: var(--ui-text-muted);
	cursor: pointer;
}

.dms-assistant-rail-button:hover {
	background: var(--ui-bg-elevated);
	color: var(--ui-text-highlighted);
}

.dms-assistant-rail-button:focus-visible {
	outline: 2px solid var(--ui-primary);
	outline-offset: -2px;
}

.dms-assistant-rail-button__tile {
	display: grid;
	place-items: center;
	width: calc(var(--spacing) * 6.5);
	height: calc(var(--spacing) * 6.5);
	border-radius: var(--radius-md);
	background: var(--dms-assistant-tint);
	outline: 1px solid var(--dms-assistant-line);
	outline-offset: -1px;
	color: var(--ui-assistant);
	font-size: var(--text-sm);
}

.dms-assistant-rail-button__dot {
	width: calc(var(--spacing) * 1.5);
	height: calc(var(--spacing) * 1.5);
	background: var(--ui-success);
}

.dms-assistant-rail-button[data-state="working"]
	.dms-assistant-rail-button__dot {
	background: var(--ui-assistant);
	animation: dms-assistant-rail-pulse 1.2s ease-in-out infinite;
}

.dms-assistant-rail-button[data-state="question"]
	.dms-assistant-rail-button__dot {
	background: var(--ui-warning);
}

.dms-assistant-rail-button[data-state="disconnected"]
	.dms-assistant-rail-button__dot {
	background: var(--ui-error);
}

.dms-assistant-rail-button__name {
	writing-mode: vertical-rl;
	font-size: var(--text-xs);
	font-weight: var(--font-weight-semibold);
	letter-spacing: var(--tracking-wide);
}

.dms-assistant-rail-button__caret {
	width: calc(var(--spacing) * 3.5);
	height: calc(var(--spacing) * 3.5);
	margin-top: auto;
}

@keyframes dms-assistant-rail-pulse {
	50% {
		opacity: 0.35;
	}
}

@media (prefers-reduced-motion: reduce) {
	.dms-assistant-rail-button[data-state="working"]
		.dms-assistant-rail-button__dot {
		animation: none;
	}
}
</style>
