<script setup lang="ts">
import { computed, ref } from "vue";
import { clearOfStrip } from "../constants/strip";

/**
 * One selector of the composer's bottom row: its icon, its label and, with
 * `items`, a caret that opens its menu. Without `items` it only shows the
 * choice. In a narrow composer the label is visually hidden and stays the
 * selector's accessible name; `title` is its tooltip.
 */
interface Props {
	icon: string;
	label: string;
	title: string;
	items?: ReadonlyArray<object | ReadonlyArray<object>>;
}

defineOptions({ inheritAttrs: false });
const props = defineProps<Props>();

const PANEL_SELECTOR = ".dms-assistant-panel";

/**
 * The menu is teleported out of the panel, so the panel bounds it: it is the
 * menu's collision boundary, and the menu's real element is no wider than the
 * room the boundary leaves it, nor than 420 px (spelled out in the class so Tailwind sees it).
 */
const trigger = ref<{ $el: HTMLElement } | null>(null);
const panel = ref<Element | null>(null);

function findPanel(open: boolean): void {
	if (!open) return;
	panel.value = trigger.value?.$el.closest(PANEL_SELECTOR) ?? null;
}

const content = computed(() => ({
	...clearOfStrip({ side: "top", align: "start" }),
	collisionBoundary: panel.value ?? undefined,
}));

const WRAP = "whitespace-normal [overflow-wrap:anywhere] text-clip";
const menuUi = {
	content: "max-w-[min(420px,var(--reka-popper-available-width))]",
	itemLabel: WRAP,
	itemDescription: WRAP,
	label: "whitespace-normal [overflow-wrap:anywhere]",
};
</script>

<template>
	<UDropdownMenu
		v-if="props.items"
		:items="props.items"
		:content="content"
		:ui="menuUi"
		@update:open="findPanel"
	>
		<UButton
			ref="trigger"
			v-bind="$attrs"
			color="neutral"
			variant="ghost"
			size="xs"
			class="cb-mode-btn"
			:title="props.title"
		>
			<UIcon :name="props.icon" />
			<span class="cb-mode-btn__label">{{ props.label }}</span>
			<UIcon name="i-ph-caret-down" />
		</UButton>
	</UDropdownMenu>
	<span v-else v-bind="$attrs" class="cb-mode-label" :title="props.title">
		<UIcon :name="props.icon" />
		<span class="cb-mode-btn__label">{{ props.label }}</span>
	</span>
</template>

<style scoped>
.cb-mode-btn,
.cb-mode-label {
	position: relative;
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.25);
	min-width: 0;
	height: calc(var(--spacing) * 6.5);
	padding: 0 calc(var(--spacing) * 2);
	color: var(--ui-text-muted);
	font-size: var(--text-xs);
	font-weight: var(--font-weight-semibold);
	white-space: nowrap;
}

.cb-mode-btn {
	border: var(--border-width-thin) solid transparent;
	border-radius: var(--radius-md);
	background: transparent;
	cursor: pointer;
}

.cb-mode-btn:hover {
	background: var(--ui-bg-elevated);
	color: var(--ui-text-highlighted);
}

.cb-mode-btn.is-success {
	color: var(--ui-success);
}

.cb-mode-btn.is-warning {
	color: var(--ui-warning);
}

.cb-mode-btn__label {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
}

@container cb-composer (width < 544px) {
	.cb-mode-btn__label {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
}
</style>
