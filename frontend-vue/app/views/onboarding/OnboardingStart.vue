<script setup lang="ts">
import { useChatI18n } from "../../chat/composables/useChatI18n";
import { useOnboarding } from "../../onboarding/runtime";
import OnboardingDontShow from "./OnboardingDontShow.vue";
import OnboardingFrame from "./OnboardingFrame.vue";

/** The starting point of an empty project: dms's "New mockup" form, where a title, a description, files and a database are given. */
const onboarding = useOnboarding();
const { t } = useChatI18n();
</script>

<template>
	<OnboardingFrame
		:title="t('dms_assistant.views.onboarding.start.title')"
		:lede="t('dms_assistant.views.onboarding.start.lede')"
	>
		<DmsRowButton
			data-new-mockup
			class="border-default hover:border-accented hover:bg-elevated/50 focus-visible:ring-primary group mt-6 flex w-full items-start gap-3.5 rounded-xl border p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
			@click="onboarding.openNewMockup()"
		>
			<span
				class="text-secondary grid size-10 shrink-0 place-items-center rounded-lg bg-(--dms-assistant-tint)"
				aria-hidden="true"
			>
				<UIcon name="i-ph-frame-corners" class="size-5" />
			</span>
			<span class="min-w-0 flex-1">
				<span class="text-highlighted block text-sm font-semibold">
					{{ t("dms_assistant.views.onboarding.start.card_title") }}
				</span>
				<span class="text-muted text-md/5 mt-0.5 block">
					{{ t("dms_assistant.views.onboarding.start.card_text") }}
				</span>
			</span>
			<UIcon
				name="i-ph-arrow-right"
				class="text-dimmed mt-3 size-4 shrink-0 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
			/>
		</DmsRowButton>
		<template #footer>
			<OnboardingDontShow />
			<span class="flex-1" />
			<UButton
				:label="t('dms_assistant.views.onboarding.start.explore')"
				color="neutral"
				variant="ghost"
				@click="onboarding.close()"
			/>
		</template>
	</OnboardingFrame>
</template>
