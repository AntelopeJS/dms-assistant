<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { SavedPromptSummary } from "../composables/useSavedPrompts";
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
	/** The member's first saved prompts, each offered to run or to use as a draft. */
	prompts?: readonly SavedPromptSummary[];
}

interface Emits {
	suggest: [text: string];
	openAccess: [path: string];
	runPrompt: [prompt: SavedPromptSummary];
	draftPrompt: [prompt: SavedPromptSummary];
	openPrompts: [];
}

const props = withDefaults(defineProps<Props>(), {
	prompts: () => [],
});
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
		<section
			v-if="prompts.length > 0"
			class="cb-prompts"
			:aria-label="t('dms_assistant.panel.empty.prompts.title')"
		>
			<header class="cb-prompts__head">
				<span>{{ t("dms_assistant.panel.empty.prompts.title") }}</span>
				<UButton
					size="xs"
					color="neutral"
					variant="link"
					trailing-icon="i-ph-arrow-right"
					:label="t('dms_assistant.panel.empty.prompts.all')"
					@click="emit('openPrompts')"
				/>
			</header>
			<ul class="cb-prompts__list">
				<li v-for="prompt in prompts" :key="prompt.id" class="cb-prompt">
					<UIcon name="i-ph-bookmark-simple" class="cb-prompt__icon" />
					<span class="cb-prompt__name" :title="prompt.text">
						{{ prompt.name }}
					</span>
					<UButton
						size="xs"
						color="neutral"
						variant="ghost"
						icon="i-ph-note-pencil"
						:aria-label="
							t('dms_assistant.panel.empty.prompts.draft', {
								name: prompt.name,
							})
						"
						:title="t('dms_assistant.panel.empty.prompts.draft_short')"
						@click="emit('draftPrompt', prompt)"
					/>
					<UButton
						size="xs"
						color="secondary"
						variant="soft"
						icon="i-ph-play"
						:label="t('dms_assistant.panel.empty.prompts.run_short')"
						:aria-label="
							t('dms_assistant.panel.empty.prompts.run', { name: prompt.name })
						"
						@click="emit('runPrompt', prompt)"
					/>
				</li>
			</ul>
		</section>
	</div>
</template>

<style scoped>
.cb-empty {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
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

.cb-prompts {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: calc(var(--spacing) * 1.5);
	width: 100%;
	margin-top: calc(var(--spacing) * 4.5);
	text-align: left;
}

.cb-prompts__head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	min-height: calc(var(--spacing) * 6);
	font-size: var(--text-xs);
	font-weight: var(--font-weight-semibold);
	letter-spacing: var(--tracking-wide);
	text-transform: uppercase;
	color: var(--ui-text-muted);
}

.cb-prompts__list {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: calc(var(--spacing) * 1);
	margin: 0;
	padding: 0;
	list-style: none;
}

.cb-prompt {
	display: flex;
	min-width: 0;
	align-items: center;
	gap: calc(var(--spacing) * 2);
	min-height: calc(var(--spacing) * 8.5);
	padding: calc(var(--spacing) * 0.75) calc(var(--spacing) * 1)
		calc(var(--spacing) * 0.75) calc(var(--spacing) * 2.5);
	border: var(--dms-card-border-width) solid var(--ui-border);
	border-radius: var(--dms-radius-card);
	background: var(--dms-surface-card);
	transition: border-color 150ms;
}

.cb-prompt:hover {
	border-color: var(--dms-assistant-line);
}

.cb-prompt__icon {
	width: calc(var(--spacing) * 3.5);
	height: calc(var(--spacing) * 3.5);
	flex: none;
	color: var(--ui-assistant);
}

.cb-prompt__name {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	font-size: var(--text-xs);
	color: var(--ui-text-toned);
	text-overflow: ellipsis;
	white-space: nowrap;
}
</style>
