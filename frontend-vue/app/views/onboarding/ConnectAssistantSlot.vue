<script setup lang="ts">
import { computed, defineAsyncComponent, inject, watch } from "vue";
import { ONBOARDING_CONTROLLER_KEY } from "../../onboarding/runtime";

const ConnectAssistant = defineAsyncComponent(
	() => import("../../components/ConnectAssistant.vue"),
);

/**
 * What the DMS new-mockup page draws above its form, injected under `SIGN_IN_BLOCK_KEY`: the
 * connect block while the onboarding state is read and no working sign-in is detected, nothing
 * otherwise. The block leaves in the same tick the state turns signed in. When the first read
 * failed, it asks again as the page mounts. The plugin provides this component on every page, so the
 * block's own code loads only where the block shows.
 */
const onboarding = inject(ONBOARDING_CONTROLLER_KEY, null);

const controller = computed(() => onboarding?.value ?? null);
const isShown = computed(() => {
	const current = controller.value;
	return current !== null && current.isRead.value && !current.works.value;
});

watch(
	controller,
	(current) => {
		if (current?.isRead.value === false) {
			void current.load().catch(() => undefined);
		}
	},
	{ immediate: true },
);
</script>

<template>
	<ConnectAssistant v-if="isShown" />
</template>
