<script setup lang="ts">
import type { ProviderName } from "../../onboarding/contract";

/** The provider's mark in its brand colour: Anthropic's A, OpenAI's logo. */
interface Props {
	provider: ProviderName;
	size?: "sm" | "md";
}

defineProps<Props>();
</script>

<template>
	<span
		class="grid shrink-0 place-items-center rounded-lg font-semibold"
		:class="[
			size === 'sm' ? 'size-7 text-xs' : 'size-8 text-sm',
			provider === 'claude'
				? 'bg-brand-claude/12 text-brand-claude'
				: 'bg-brand-openai/12 text-brand-openai',
		]"
		aria-hidden="true"
	>
		<template v-if="provider === 'claude'">A</template>
		<UIcon v-else name="i-ph-open-ai-logo" class="size-4" />
	</span>
</template>
