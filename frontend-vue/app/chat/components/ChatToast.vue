<script setup lang="ts">
import type { PhosphorIcon } from "../types/toast";

/** A transient notice over the chat's lower edge: an icon, its text, and an optional action. */
interface Props {
	icon: PhosphorIcon;
}

defineProps<Props>();
</script>

<template>
	<div class="cb-toast" role="status">
		<UIcon :name="icon" class="cb-toast__icon" />
		<span class="cb-toast__text"><slot /></span>
		<slot name="action" />
	</div>
</template>

<style scoped>
.cb-toast {
	position: absolute;
	right: calc(var(--spacing) * 3);
	bottom: calc(var(--spacing) * 3);
	left: calc(var(--spacing) * 3);
	z-index: 7;
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2.5);
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 2.5)
		calc(var(--spacing) * 2.5) calc(var(--spacing) * 3);
	border: var(--border-width-thin) solid var(--ui-border-accented);
	border-radius: var(--radius-lg);
	background: var(--ui-bg-elevated);
	box-shadow: var(--dms-shadow-pop);
	font-size: var(--text-xs);
}

.cb-toast__icon {
	width: calc(var(--spacing) * 3.75);
	height: calc(var(--spacing) * 3.75);
	flex: none;
	color: var(--ui-text-muted);
}

.cb-toast__text {
	flex: 1;
	min-width: 0;
}
</style>
