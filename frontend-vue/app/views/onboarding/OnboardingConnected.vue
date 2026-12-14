<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../../chat/composables/useChatI18n";
import type { ConnectView } from "../../onboarding/flow";
import { useOnboarding } from "../../onboarding/runtime";
import { loginOf } from "../../onboarding/contract";
import { accountSummary, providerName, sourceText } from "./login-text";
import OnboardingFrame from "./OnboardingFrame.vue";

/** A login works: the account the assistant runs on, with a way to pick another AI. */
const props = defineProps<{
	view: Extract<ConnectView, { kind: "connected" }>;
}>();

const onboarding = useOnboarding();
const { t } = useChatI18n();

const login = computed(() => {
	const state = onboarding.state.value;
	const found = state ? loginOf(state, props.view.provider) : undefined;
	return found?.status === "signed-in" ? found : undefined;
});
const providers = computed(() => onboarding.state.value?.providers ?? []);

const title = computed(() => {
	switch (props.view.provider) {
		case "claude":
			return t("dms_assistant.views.onboarding.connected.title_claude");
		case "codex":
			return t("dms_assistant.views.onboarding.connected.title_codex");
		default:
			return t("dms_assistant.views.onboarding.connected.title_acp", {
				agent: providerName(props.view.provider, providers.value),
			});
	}
});

const source = computed(() => {
	const text = login.value ? sourceText(t, login.value.source) : "";
	return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
});
</script>

<template>
	<OnboardingFrame
		:title="title"
		:lede="t('dms_assistant.views.onboarding.connected.lede')"
	>
		<template #lead>
			<DmsIconWell
				icon="i-ph-sparkle"
				tone="secondary"
				size="2xl"
				class="mb-4"
			/>
		</template>
		<div
			v-if="login"
			class="bg-success/10 text-success mt-6 flex items-center gap-2.5 rounded-xl px-4 py-3 text-sm font-semibold"
		>
			<UIcon name="i-ph-check-circle-fill" class="size-5 shrink-0" />
			<span class="min-w-0 truncate">
				{{ accountSummary(view.provider, providers, login) }}
			</span>
			<span class="ms-auto shrink-0 text-xs font-medium opacity-80">
				{{ source }}
			</span>
		</div>
		<template #footer>
			<span class="flex-1" />
			<UButton
				:label="t('dms_assistant.views.onboarding.connected.another')"
				icon="i-ph-arrows-left-right"
				color="neutral"
				variant="outline"
				data-use-another
				@click="onboarding.send({ type: 'choose-another' })"
			/>
		</template>
	</OnboardingFrame>
</template>
