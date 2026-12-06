<script setup lang="ts">
import { computed, inject } from "vue";
import { ASSISTANT_SESSION_KEY } from "../runtime/assistant-session";
import { LAUNCHER_ICON } from "../runtime/constants";
import type { LauncherState } from "../runtime/launcher-state";

const sessionRef = inject(ASSISTANT_SESSION_KEY, null);
const state = computed<LauncherState>(
	() => sessionRef?.value?.launcherState.value ?? "connected",
);
</script>

<template>
	<span class="dms-assistant-launcher" :data-state="state" aria-hidden="true">
		<UIcon :name="LAUNCHER_ICON" class="dms-assistant-launcher__icon" />
		<span class="dms-assistant-launcher__dot rounded-full" />
	</span>
</template>

<style scoped>
.dms-assistant-launcher {
	position: relative;
	display: inline-flex;
	width: calc(var(--spacing) * 4.5);
	height: calc(var(--spacing) * 4.5);
	flex: none;
}

.dms-assistant-launcher__icon {
	width: calc(var(--spacing) * 4.5);
	height: calc(var(--spacing) * 4.5);
	transform-origin: center;
	transition:
		color 0.2s ease,
		opacity 0.2s ease;
}

.dms-assistant-launcher__dot {
	position: absolute;
	right: -3px;
	bottom: -3px;
	width: calc(var(--spacing) * 1.75);
	height: calc(var(--spacing) * 1.75);
	box-sizing: border-box;
	background: currentColor;
	outline: 1.5px solid var(--ui-bg);
	opacity: 0;
	transform: scale(0.4);
	transition:
		opacity 0.2s ease,
		transform 0.2s ease,
		background-color 0.2s ease;
}

.dms-assistant-launcher__dot::after {
	content: "";
	position: absolute;
	inset: 0;
	border-radius: inherit;
	background: var(--ui-warning);
	opacity: 0;
}

.dms-assistant-launcher:not([data-state="connected"])
	.dms-assistant-launcher__dot {
	opacity: 1;
	transform: scale(1);
}

.dms-assistant-launcher[data-state="disconnected"]
	.dms-assistant-launcher__icon {
	opacity: 0.4;
}

.dms-assistant-launcher[data-state="disconnected"]
	.dms-assistant-launcher__dot {
	background: var(--ui-bg);
	border: 1.5px solid var(--ui-text-dimmed);
	outline: none;
}

.dms-assistant-launcher[data-state="connected"] {
	animation: dms-assistant-launcher-settle 0.45s ease-out;
}

.dms-assistant-launcher[data-state="working"] .dms-assistant-launcher__icon {
	color: var(--ui-primary);
	animation: dms-assistant-launcher-twinkle 2.6s ease-in-out infinite;
}

.dms-assistant-launcher[data-state="working"] .dms-assistant-launcher__dot {
	background: var(--ui-primary);
}

.dms-assistant-launcher[data-state="finished"] .dms-assistant-launcher__icon {
	animation: dms-assistant-launcher-pop 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.dms-assistant-launcher[data-state="finished"] .dms-assistant-launcher__dot {
	background: var(--ui-success);
	animation: dms-assistant-launcher-dot-in 0.5s
		cubic-bezier(0.34, 1.56, 0.64, 1);
}

.dms-assistant-launcher[data-state="question"] .dms-assistant-launcher__icon {
	animation: dms-assistant-launcher-nudge 5s ease-in-out infinite;
}

.dms-assistant-launcher[data-state="question"] .dms-assistant-launcher__dot {
	color: var(--ui-warning);
	background: currentColor;
	box-shadow: var(--shadow-halo);
}

.dms-assistant-launcher[data-state="question"]
	.dms-assistant-launcher__dot::after {
	animation: dms-assistant-launcher-ping 1.8s cubic-bezier(0, 0, 0.2, 1)
		infinite;
}

@keyframes dms-assistant-launcher-settle {
	from {
		transform: scale(0.88);
	}
}

@keyframes dms-assistant-launcher-twinkle {
	0%,
	100% {
		opacity: 1;
		transform: scale(1) rotate(0deg);
	}
	50% {
		opacity: 0.78;
		transform: scale(1.14) rotate(14deg);
	}
}

@keyframes dms-assistant-launcher-pop {
	0% {
		transform: scale(0.8);
	}
	60% {
		transform: scale(1.22);
	}
}

@keyframes dms-assistant-launcher-dot-in {
	from {
		opacity: 0;
		transform: scale(0);
	}
}

@keyframes dms-assistant-launcher-nudge {
	0%,
	84%,
	100% {
		transform: rotate(0deg);
	}
	88% {
		transform: rotate(-14deg);
	}
	92% {
		transform: rotate(11deg);
	}
	96% {
		transform: rotate(-5deg);
	}
}

@keyframes dms-assistant-launcher-ping {
	0% {
		opacity: 0.55;
		transform: scale(1);
	}
	75%,
	100% {
		opacity: 0;
		transform: scale(2.6);
	}
}

:root.dms-reduce-motion .dms-assistant-launcher,
:root.dms-reduce-motion .dms-assistant-launcher__icon,
:root.dms-reduce-motion .dms-assistant-launcher__dot,
:root.dms-reduce-motion .dms-assistant-launcher__dot::after {
	animation: none !important;
	transition: none;
}

@media (prefers-reduced-motion: reduce) {
	:root:not(.dms-full-motion) .dms-assistant-launcher,
	:root:not(.dms-full-motion) .dms-assistant-launcher__icon,
	:root:not(.dms-full-motion) .dms-assistant-launcher__dot,
	:root:not(.dms-full-motion) .dms-assistant-launcher__dot::after {
		animation: none !important;
		transition: none;
	}
}
</style>
