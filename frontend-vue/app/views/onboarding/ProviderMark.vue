<script setup lang="ts">
import type { ProviderName } from "../../onboarding/contract";

/** The provider's mark in its brand colour: Anthropic's A, OpenAI's logo, a neutral robot for any ACP agent. */
interface Props {
	provider: ProviderName;
	size?: "sm" | "md";
}

defineProps<Props>();

/** Each brand's colours; any ACP agent gets a neutral mark. */
function toneOf(provider: ProviderName): string {
	switch (provider) {
		case "claude":
			return "bg-brand-claude/12 text-brand-claude";
		case "codex":
			return "bg-brand-openai/12 text-brand-openai";
		default:
			return "bg-elevated text-toned";
	}
}
</script>

<template>
	<span
		class="grid shrink-0 place-items-center rounded-lg font-semibold"
		:class="[
			size === 'sm' ? 'size-7 text-xs' : 'size-8 text-sm',
			toneOf(provider),
		]"
		aria-hidden="true"
	>
		<template v-if="provider === 'claude'">A</template>
		<UIcon
			v-else
			:name="provider === 'codex' ? 'i-ph-open-ai-logo' : 'i-ph-robot'"
			class="size-4"
		/>
	</span>
</template>
