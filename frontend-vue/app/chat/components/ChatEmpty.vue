<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { CurrentPage } from "../types/conversation";
import type { Scope } from "../types/protocol";
import { pageName, pageSuggestions } from "../utils/suggestions";

interface Props {
	page: CurrentPage | null;
	scope: Scope;
}

interface Emits {
	suggest: [text: string];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const name = computed(() => pageName(props.page));
const suggestions = computed(() =>
	pageSuggestions(props.page).map((suggestion) => ({
		...suggestion,
		text: t(suggestion.textKey, { page: name.value }),
	})),
);
</script>

<template>
	<div class="cb-empty">
		<span class="ai-tile ai-tile--lg" aria-hidden="true">
			<UIcon name="i-ph-sparkle" />
		</span>
		<h3>
			{{
				name
					? t("dms_assistant.panel.empty.title_page", { page: name })
					: t("dms_assistant.panel.empty.title")
			}}
		</h3>
		<p>{{ t(`dms_assistant.panel.empty.text_${scope}`) }}</p>
		<div class="cb-suggest">
			<DmsRowButton
				v-for="suggestion in suggestions"
				:key="suggestion.textKey"
				class="cb-suggest__item"
				@click="emit('suggest', suggestion.text)"
			>
				<UIcon :name="suggestion.icon" class="cb-suggest__icon" />
				<span class="cb-suggest__text">{{ suggestion.text }}</span>
				<UBadge
					v-if="suggestion.isReadOnly"
					size="sm"
					color="neutral"
					variant="subtle"
					:label="t('dms_assistant.panel.empty.read_only')"
				/>
			</DmsRowButton>
		</div>
	</div>
</template>

<style scoped>
.cb-empty {
	display: grid;
	justify-items: center;
	gap: calc(var(--spacing) * 1.5);
	margin: auto 0;
	padding: calc(var(--spacing) * 7) calc(var(--spacing) * 5);
	text-align: center;
}

.ai-tile--lg {
	display: grid;
	place-items: center;
	width: calc(var(--spacing) * 11);
	height: calc(var(--spacing) * 11);
	border-radius: var(--radius-lg);
	background: var(--dms-assistant-tint);
	outline: 1px solid var(--dms-assistant-line);
	outline-offset: -1px;
	box-shadow: var(--shadow-halo-lg);
	color: var(--ui-assistant);
	font-size: var(--text-xl);
}

.cb-empty h3 {
	margin: calc(var(--spacing) * 2.5) 0 0;
	font-size: var(--text-lg);
	font-weight: var(--font-weight-semibold);
	line-height: var(--leading-tight);
	letter-spacing: var(--tracking-tight);
	color: var(--ui-text-highlighted);
}

.cb-empty p {
	max-width: 34ch;
	margin: 0;
	font-size: var(--text-md);
	color: var(--ui-text-muted);
}

.cb-suggest {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
	width: 100%;
	margin-top: calc(var(--spacing) * 3.5);
	text-align: left;
}

.cb-suggest__item {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2.5);
	min-height: calc(var(--spacing) * 9);
	padding: calc(var(--spacing) * 1.5) calc(var(--spacing) * 2.5);
	border: 1px solid var(--ui-border);
	border-radius: var(--radius-md);
	background: var(--dms-surface-card);
	color: var(--ui-text-toned);
	font: inherit;
	font-size: var(--text-xs);
	text-align: left;
	cursor: pointer;
}

.cb-suggest__item:hover {
	border-color: var(--dms-assistant-line);
	color: var(--ui-text-highlighted);
}

.cb-suggest__icon {
	width: calc(var(--spacing) * 3.75);
	height: calc(var(--spacing) * 3.75);
	flex: none;
	color: var(--ui-assistant);
}

.cb-suggest__text {
	flex: 1;
}
</style>
