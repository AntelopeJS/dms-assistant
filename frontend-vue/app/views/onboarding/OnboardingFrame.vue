<script setup lang="ts">
import { useChatI18n } from "../../chat/composables/useChatI18n";
import { useOnboarding } from "../../onboarding/runtime";

/**
 * One view of the connect block: its heading, its content, then its footer under a rule.
 */
interface Props {
	title?: string;
	lede?: string;
	canGoBack?: boolean;
}

defineProps<Props>();

const onboarding = useOnboarding();
const { t } = useChatI18n();
</script>

<template>
	<div class="flex flex-col px-6 py-6" data-onboarding-body>
		<slot name="lead" />
		<h2
			v-if="title || $slots.title"
			class="text-highlighted text-lg/7 font-semibold tracking-tight text-balance"
		>
			<slot name="title">{{ title }}</slot>
		</h2>
		<p
			v-if="lede || $slots.lede"
			class="text-toned mt-1.5 max-w-116 text-sm/6 text-pretty"
		>
			<slot name="lede">{{ lede }}</slot>
		</p>
		<slot />
		<p
			v-if="onboarding.problem.value"
			class="text-error mt-4 text-xs"
			role="alert"
		>
			{{ onboarding.problem.value }}
		</p>
	</div>
	<div
		v-if="$slots.footer || canGoBack"
		class="border-default border-t-thin flex min-h-15 shrink-0 flex-wrap items-center gap-2 px-5 py-3"
	>
		<UButton
			v-if="canGoBack"
			:label="t('dms_assistant.views.onboarding.back')"
			icon="i-ph-arrow-left"
			color="neutral"
			variant="ghost"
			@click="onboarding.send({ type: 'back' })"
		/>
		<span class="flex-1" />
		<slot name="footer" />
	</div>
</template>
