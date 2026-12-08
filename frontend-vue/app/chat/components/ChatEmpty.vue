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
		<a
			v-if="block === 'link_subscription' && accessPath !== null"
			class="cb-empty__link"
			:href="accessPath"
			@click.prevent="emit('openAccess', accessPath)"
		>
			{{ t("dms_assistant.panel.empty.blocked_link_subscription_link") }}
		</a>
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
			<button
				v-for="suggestion in suggestions"
				:key="suggestion.textKey"
				type="button"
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
			</button>
		</div>
	</div>
</template>

<style scoped>
.cb-empty {
	display: grid;
	justify-items: center;
	gap: 6px;
	margin: auto 0;
	padding: 28px 20px;
	text-align: center;
}

.ai-tile--lg {
	display: grid;
	place-items: center;
	width: 44px;
	height: 44px;
	border-radius: 12px;
	background: var(--ai-tint);
	box-shadow:
		inset 0 0 0 1px var(--ai-line),
		0 0 0 6px var(--ai-tint);
	color: var(--ai);
	font-size: 22px;
}

.cb-empty h3 {
	margin: 10px 0 0;
	font-size: 17px;
	font-weight: 650;
	line-height: 1.3;
	letter-spacing: -0.02em;
	color: var(--ui-text-highlighted);
}

.cb-empty p {
	max-width: 34ch;
	margin: 0;
	font-size: 13px;
	color: var(--ui-text-muted);
}

.cb-empty__link {
	margin-top: 8px;
	font-size: 12.5px;
	color: var(--ai);
}

.cb-suggest {
	display: grid;
	gap: 6px;
	width: 100%;
	margin-top: 14px;
	text-align: left;
}

.cb-suggest button {
	display: flex;
	align-items: center;
	gap: 10px;
	min-height: 36px;
	padding: 6px 10px;
	border: 1px solid var(--ui-border);
	border-radius: var(--ai-radius-sm);
	background: var(--dms-surface-card);
	color: var(--ui-text-toned);
	font-size: 12.5px;
	text-align: left;
	cursor: pointer;
}

.cb-suggest button:hover {
	border-color: var(--ai-line);
	color: var(--ui-text-highlighted);
}

.cb-suggest__icon {
	width: 15px;
	height: 15px;
	flex: none;
	color: var(--ai);
}

.cb-suggest__text {
	flex: 1;
}
</style>
