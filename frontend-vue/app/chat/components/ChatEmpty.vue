<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { CurrentPage } from "../types/conversation";
import type { AssistantMode, Scope } from "../types/protocol";
import {
	accessBlock,
	accessLinkPath,
	type AssistantAccess,
} from "../utils/access";
import { pageName, pageSuggestions } from "../utils/suggestions";

interface Props {
	page: CurrentPage | null;
	scope: Scope;
	assistant: AssistantMode;
	/** Whether Analyst may propose dashboard actions the user confirms. */
	canAct: boolean;
	/** What the DMS says of the user's access: it may say the assistant cannot be used. */
	access: AssistantAccess | null;
}

interface Emits {
	suggest: [text: string];
	openAccess: [path: string];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const block = computed(() => accessBlock(props.access));
const accessPath = computed(() =>
	props.access === null ? null : accessLinkPath(props.access),
);
const name = computed(() => pageName(props.page));
const isAnalyst = computed(() => props.assistant === "analyst");
const title = computed(() => {
	if (isAnalyst.value)
		return name.value
			? t("dms_assistant.panel.empty.title_page_analyst", { page: name.value })
			: t("dms_assistant.panel.empty.title_analyst");
	return name.value
		? t("dms_assistant.panel.empty.title_page", { page: name.value })
		: t("dms_assistant.panel.empty.title");
});
const text = computed(() => {
	if (!isAnalyst.value)
		return t(`dms_assistant.panel.empty.text_${props.scope}`);
	return props.canAct
		? t("dms_assistant.panel.empty.text_analyst_act")
		: t("dms_assistant.panel.empty.text_analyst");
});
const suggestions = computed(() =>
	pageSuggestions(props.page, props.assistant).map((suggestion) => ({
		...suggestion,
		text: t(suggestion.textKey, { page: name.value }),
	})),
);
</script>

<template>
	<div v-if="block !== null" class="cb-empty cb-empty--blocked">
		<span class="ai-tile ai-tile--lg" aria-hidden="true">
			<UIcon name="i-ph-lock-key" />
		</span>
		<h3>
			{{ t(`dms_assistant.panel.empty.blocked_${block}_title`) }}
		</h3>
		<p>
			{{ t(`dms_assistant.panel.empty.blocked_${block}_text`) }}
		</p>
		<ULink
			v-if="block === 'link_subscription' && accessPath !== null"
			raw
			class="cb-empty__link"
			:to="accessPath"
			@click.prevent="emit('openAccess', accessPath)"
		>
			{{ t("dms_assistant.panel.empty.blocked_link_subscription_link") }}
		</ULink>
	</div>
	<div v-else class="cb-empty">
		<span class="ai-tile ai-tile--lg" aria-hidden="true">
			<UIcon name="i-ph-sparkle" />
		</span>
		<h3>
			{{ title }}
		</h3>
		<p>
			{{ text }}
		</p>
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
					v-if="suggestion.isReadOnly && !isAnalyst"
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

.cb-empty__link {
	margin-top: calc(var(--spacing) * 2);
	font-size: var(--text-xs);
	color: var(--ui-primary);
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
	border: var(--dms-card-border-width) solid var(--ui-border);
	border-radius: var(--dms-radius-card);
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
