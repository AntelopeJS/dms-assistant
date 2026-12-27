<script setup lang="ts">
import { computed, inject, onMounted, watch } from "vue";
import { useChatI18n } from "../chat/composables/useChatI18n";
import { ONBOARDING_CONTROLLER_KEY } from "../onboarding/runtime";
import OnboardingAcp from "../views/onboarding/OnboardingAcp.vue";
import OnboardingAi from "../views/onboarding/OnboardingAi.vue";
import OnboardingClaude from "../views/onboarding/OnboardingClaude.vue";
import OnboardingCodex from "../views/onboarding/OnboardingCodex.vue";
import OnboardingConnected from "../views/onboarding/OnboardingConnected.vue";

/**
 * The assistant's sign-in block: the AI step, the sign-in of the provider picked and the
 * Connected view, as one card. It draws nothing while there is no controller (a user who is not the
 * owner, production, the sidecar off) or the onboarding state is unread. It reads the state again
 * when it mounts, so the Settings page shows the logins as they stand. When the assistant's AI
 * changes, it refreshes the page's blocks, so the Settings form beside it shows the new one.
 */
const onboarding = inject(ONBOARDING_CONTROLLER_KEY, null);
const { t } = useChatI18n();

const controller = computed(() => onboarding?.value ?? null);
const view = computed(() =>
	controller.value?.isRead.value ? controller.value.flow.value.view : null,
);

watch(
	() => controller.value?.state.value?.provider,
	(provider, previous) => {
		if (previous !== undefined && provider !== undefined)
			void refreshPageBlocks();
	},
);

onMounted(() => {
	void controller.value?.load().catch(() => undefined);
});
</script>

<template>
	<section
		v-if="view"
		:aria-label="t('dms_assistant.views.onboarding.label')"
		class="bg-default ring-default flex flex-col overflow-hidden rounded-2xl ring-1"
		data-connect-assistant
	>
		<OnboardingAi v-if="view.kind === 'ai'" :view="view" />
		<OnboardingClaude v-else-if="view.kind === 'claude'" />
		<OnboardingCodex v-else-if="view.kind === 'codex'" :view="view" />
		<OnboardingAcp v-else-if="view.kind === 'acp'" :view="view" />
		<OnboardingConnected v-else :view="view" />
	</section>
</template>
