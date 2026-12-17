<script setup lang="ts">
import type { Ref } from "vue";
import type { LauncherState } from "../../runtime/launcher-state";
import { useChatI18n } from "../composables/useChatI18n";
import { STRIP_WIDTH_PX } from "../constants/strip";
import RailButton from "./RailButton.vue";

interface Props {
	isOpen: Readonly<Ref<boolean>>;
	state: Readonly<Ref<LauncherState>>;
	onToggle: () => void;
}

const props = defineProps<Props>();
const { t } = useChatI18n();

const STRIP_WIDTH = `${STRIP_WIDTH_PX}px`;
</script>

<template>
	<aside
		class="dms-assistant-chat-tokens dms-assistant-fold"
		data-dms-side-rail
		:aria-label="t('dms_assistant.panel.assistant')"
		:data-state="props.state.value"
		:data-open="props.isOpen.value || undefined"
	>
		<RailButton
			:is-open="props.isOpen.value"
			:state="props.state.value"
			@click="props.onToggle"
		/>
	</aside>
</template>

<style scoped>
.dms-assistant-fold {
	position: fixed;
	top: var(--dms-side-panel-top, 0px);
	right: 0;
	bottom: 0;
	z-index: 0;
	width: v-bind("STRIP_WIDTH");
	border-left: var(--border-width-thin) solid var(--ui-border);
	background: var(--dms-bg-sidebar, var(--ui-bg));
}

:global(body:not(:has([data-dms-docks-side-panel])) .dms-assistant-fold) {
	display: none;
}

@media (min-width: 1024px) {
	.dms-assistant-fold[data-open] {
		display: none;
	}

	:global(body:has(.dms-assistant-fold[data-open])) {
		--dms-side-rail-width: 0px;
	}
}
</style>
