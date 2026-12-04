<script setup lang="ts">
import { computed, type Ref } from "vue";
import { launcherLabel } from "../../runtime/assistant-commands";
import { SIDE_PANEL_DOM_ID } from "../../runtime/constants";
import type { LauncherState } from "../../runtime/launcher-state";
import { useChatI18n } from "../composables/useChatI18n";
import { STRIP_WIDTH_PX } from "../constants/strip";

interface Props {
	isOpen: Readonly<Ref<boolean>>;
	state: Readonly<Ref<LauncherState>>;
	onToggle: () => void;
}

const props = defineProps<Props>();
const { t } = useChatI18n();

const STRIP_WIDTH = `${STRIP_WIDTH_PX}px`;

const label = computed(() => launcherLabel(t, props.state.value));
</script>

<template>
	<aside
		class="dms-assistant-chat-tokens dms-assistant-fold"
		data-dms-side-rail
		:aria-label="t('dms_assistant.panel.assistant')"
		:data-state="props.state.value"
	>
		<button
			type="button"
			class="dms-assistant-fold__button"
			:aria-label="label"
			:aria-expanded="props.isOpen.value"
			:aria-controls="props.isOpen.value ? SIDE_PANEL_DOM_ID : undefined"
			:title="label"
			@click="props.onToggle"
		>
			<span class="dms-assistant-fold__tile" aria-hidden="true">
				<UIcon name="i-ph-sparkle" />
			</span>
			<span class="dms-assistant-fold__dot" aria-hidden="true" />
			<span class="dms-assistant-fold__name">
				{{ t("dms_assistant.panel.assistant") }}
			</span>
			<UIcon
				:name="
					props.isOpen.value
						? 'i-ph-caret-double-right'
						: 'i-ph-caret-double-left'
				"
				class="dms-assistant-fold__caret"
			/>
		</button>
	</aside>
</template>

<style scoped>
.dms-assistant-fold {
	position: fixed;
	top: var(--dms-side-panel-top, 0px);
	right: 0;
	bottom: 0;
	z-index: 40;
	width: v-bind("STRIP_WIDTH");
	border-left: 1px solid var(--ui-border);
	background: var(--dms-bg-sidebar, var(--ui-bg));
}

:global(body:not(:has([data-dms-docks-side-panel])) .dms-assistant-fold) {
	display: none;
}

.dms-assistant-fold__button {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 10px;
	width: 100%;
	height: 100%;
	padding: 10px 0;
	border: 0;
	background: transparent;
	color: var(--ui-text-muted);
	cursor: pointer;
}

.dms-assistant-fold__button:hover {
	background: var(--ai-bg-hover);
	color: var(--ui-text-highlighted);
}

.dms-assistant-fold__button:focus-visible {
	outline: 2px solid var(--ui-primary);
	outline-offset: -2px;
}

.dms-assistant-fold__tile {
	display: grid;
	place-items: center;
	width: 26px;
	height: 26px;
	border-radius: var(--ai-radius-sm);
	background: var(--ai-tint);
	box-shadow: inset 0 0 0 1px var(--ai-line);
	color: var(--ai);
	font-size: 14px;
}

.dms-assistant-fold__dot {
	width: 6px;
	height: 6px;
	border-radius: 50%;
	background: var(--ui-success);
}

.dms-assistant-fold[data-state="working"] .dms-assistant-fold__dot {
	background: var(--ai);
	animation: dms-assistant-fold-pulse 1.2s ease-in-out infinite;
}

.dms-assistant-fold[data-state="question"] .dms-assistant-fold__dot {
	background: var(--ui-warning);
}

.dms-assistant-fold[data-state="disconnected"] .dms-assistant-fold__dot {
	background: var(--ui-error);
}

.dms-assistant-fold__name {
	writing-mode: vertical-rl;
	font-size: 12px;
	font-weight: 600;
	letter-spacing: 0.02em;
}

.dms-assistant-fold__caret {
	width: 14px;
	height: 14px;
	margin-top: auto;
}

@keyframes dms-assistant-fold-pulse {
	50% {
		opacity: 0.35;
	}
}

@media (prefers-reduced-motion: reduce) {
	.dms-assistant-fold[data-state="working"] .dms-assistant-fold__dot {
		animation: none;
	}
}
</style>
