<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { ProviderStatus } from "../types/settings";
import {
	accessLine,
	accessLinkPath,
	type AssistantAccess,
} from "../utils/access";

interface Props {
	access: AssistantAccess;
	providers: readonly ProviderStatus[];
}

interface Emits {
	open: [path: string];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const line = computed(() => accessLine(t, props.providers, props.access));
const path = computed(() => accessLinkPath(props.access));
</script>

<template>
	<div class="cb__access">
		<a
			v-if="path !== null"
			class="cb__access-link"
			:href="path"
			:title="line"
			@click.prevent="emit('open', path)"
		>
			{{ line }}
		</a>
		<span v-else class="cb__access-text" :title="line">{{ line }}</span>
	</div>
</template>

<style scoped>
.cb__access {
	flex: none;
	min-width: 0;
	padding: 5px 14px;
	border-bottom: 1px solid var(--ui-border);
	font: 500 10.5px var(--ai-font-mono);
	color: var(--ui-text-muted);
}

.cb__access-link,
.cb__access-text {
	display: block;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.cb__access-link {
	color: inherit;
	text-decoration: none;
}

.cb__access-link:hover {
	color: var(--ui-text-highlighted);
	text-decoration: underline;
}
</style>
