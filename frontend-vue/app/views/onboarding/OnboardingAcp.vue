<script setup lang="ts">
import { computed, ref } from "vue";
import { useChatI18n } from "../../chat/composables/useChatI18n";
import { findProvider } from "../../chat/utils/providers";
import type { OnboardingView } from "../../onboarding/flow";
import { useOnboarding } from "../../onboarding/runtime";
import OnboardingFrame from "./OnboardingFrame.vue";
import ProviderMark from "./ProviderMark.vue";

/**
 * The sign-in of one ACP agent, whichever the sidecar lists. The agent signs in with its own CLI
 * in a terminal, so this view only says what to run and asks the sidecar to check again: its CLI
 * missing reads as an install notice, and a login that works leads on to the connected view.
 */
const props = defineProps<{
	view: Extract<OnboardingView, { kind: "acp" }>;
}>();

const onboarding = useOnboarding();
const { t } = useChatI18n();

const isChecking = ref(false);
const isStillSignedOut = ref(false);

const status = computed(() => {
	const state = onboarding.state.value;
	return state ? findProvider(state.providers, props.view.provider) : undefined;
});
const agent = computed(() => status.value?.label ?? props.view.provider);
const isCliMissing = computed(() => status.value?.code === "acp_cli_missing");

async function checkAgain(): Promise<void> {
	isChecking.value = true;
	isStillSignedOut.value = false;
	const isSignedIn = await onboarding.checkAcp(props.view.provider);
	isStillSignedOut.value = !isSignedIn && onboarding.problem.value === null;
	isChecking.value = false;
}
</script>

<template>
	<OnboardingFrame
		:title="t('dms_assistant.views.onboarding.acp.title', { agent })"
		:lede="t('dms_assistant.views.onboarding.acp.lede', { agent })"
	>
		<template #lead>
			<ProviderMark :provider="view.provider" size="sm" class="mb-2" />
		</template>
		<div
			v-if="isCliMissing"
			class="border-warning/40 bg-warning/10 text-toned mt-5 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[13px]/5"
			role="status"
			data-acp-notice="install"
		>
			<UIcon name="i-ph-download-simple" class="text-warning mt-0.5 size-4" />
			<p>
				{{
					t("dms_assistant.views.onboarding.acp.install", {
						agent,
						package: status?.npmPackage ?? "",
					})
				}}
			</p>
		</div>
		<div
			v-else
			class="border-default bg-elevated/50 text-toned mt-5 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[13px]/5"
			role="status"
			data-acp-notice="sign-in"
		>
			<UIcon name="i-ph-terminal-window" class="text-muted mt-0.5 size-4" />
			<p>
				{{
					t("dms_assistant.views.onboarding.acp.sign_in", {
						command: status?.signInCommand ?? "",
					})
				}}
			</p>
		</div>
		<p
			v-if="isStillSignedOut"
			class="text-warning mt-3 text-[13px]"
			role="status"
		>
			{{
				isCliMissing
					? t("dms_assistant.views.onboarding.acp.still_missing", { agent })
					: t("dms_assistant.views.onboarding.acp.still_signed_out", { agent })
			}}
		</p>
		<p class="text-muted mt-4 text-xs/5">
			{{ t("dms_assistant.views.onboarding.acp.second_tier", { agent }) }}
		</p>
		<template #footer>
			<UButton
				:label="t('dms_assistant.views.onboarding.back')"
				icon="i-ph-arrow-left"
				color="neutral"
				variant="ghost"
				@click="onboarding.send({ type: 'back' })"
			/>
			<span class="flex-1" />
			<UButton
				:label="t('dms_assistant.views.onboarding.acp.check')"
				trailing-icon="i-ph-arrows-clockwise"
				:loading="isChecking"
				@click="checkAgain"
			/>
		</template>
	</OnboardingFrame>
</template>
