<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import OriginBadge from "./OriginBadge.vue";
import type { ConversationSummary } from "../types/conversation";
import type { Scope } from "../types/protocol";
import type { ProviderStatus } from "../types/settings";
import {
	conversationTime,
	groupConversations,
} from "../utils/conversation-groups";
import { formatTokens } from "../utils/format";
import { providerDisplayName } from "../utils/providers";
import { tokenTally } from "../utils/token-tally";

interface Props {
	open: boolean;
	conversations: ConversationSummary[];
	activeId: string;
	/** The sidecar's providers, which name the agent of an ACP conversation. */
	providers?: readonly ProviderStatus[];
	nowMs: number;
	/** Each conversation names its assistant mode: the user may run more than one. */
	showsAssistant: boolean;
}

interface Emits {
	select: [id: string];
	delete: [conversation: ConversationSummary];
	new: [];
	close: [];
}

const props = withDefaults(defineProps<Props>(), { providers: () => [] });
const emit = defineEmits<Emits>();
const { t, locale } = useChatI18n();

const SEARCH_KEY = "/";
const ESCAPE_KEY = "Escape";

const search = ref("");
const searchEl = ref<{ inputRef: HTMLInputElement | null } | null>(null);
const confirming = ref<ConversationSummary | null>(null);

const groups = computed(() =>
	groupConversations(props.conversations, props.nowMs, search.value),
);
const isEmpty = computed(() => props.conversations.length === 0);

watch(
	() => props.open,
	(isOpen) => {
		if (!isOpen) return;
		search.value = "";
		void nextTick(() => searchEl.value?.inputRef?.focus());
	},
);

/** A conversation saved before it recorded its mode is a Code mode one, the default. */
function scopeOf(item: ConversationSummary): Scope {
	return item.generationMode ?? "vibe";
}

function groupLabel(key: string, count: number): string {
	return t(`dms_assistant.panel.drawer.group_${key}`, { count });
}

function time(item: ConversationSummary): string {
	return conversationTime(
		item.updatedAtMs,
		props.nowMs,
		locale.value,
		t("dms_assistant.common.now"),
	);
}

/** Files still changed first; a chat whose changes were all undone says so. */
function changesLabel(files: number, undone: number): string {
	if (files > 0)
		return t("dms_assistant.panel.drawer.files", { count: files }, files);
	if (undone > 0)
		return t(
			"dms_assistant.panel.drawer.files_undone",
			{ count: undone },
			undone,
		);
	return t("dms_assistant.panel.drawer.no_changes");
}

function meta(item: ConversationSummary): string[] {
	const parts: string[] = [];
	const isAnalyst = item.assistant === "analyst";
	if (props.showsAssistant)
		parts.push(
			t(
				isAnalyst
					? "dms_assistant.panel.composer.assistant.analyst"
					: "dms_assistant.panel.composer.assistant.builder",
			),
		);
	if (!isAnalyst)
		parts.push(changesLabel(item.filesChanged ?? 0, item.filesUndone ?? 0));
	if (item.provider !== undefined && item.provider !== "claude")
		parts.push(providerDisplayName(t, props.providers, item.provider));
	const { newTokens } = tokenTally(item.totalTokens ?? 0, item.cacheReadTokens);
	if (newTokens > 0)
		parts.push(
			t("dms_assistant.panel.drawer.tokens", {
				count: formatTokens(newTokens),
			}),
		);
	return parts;
}

function requestDelete(item: ConversationSummary): void {
	if (item.isRunning === true) {
		confirming.value = item;
		return;
	}
	emit("delete", item);
}

function onConfirmOpenChange(isOpen: boolean): void {
	if (!isOpen) confirming.value = null;
}

function confirmDelete(): void {
	const item = confirming.value;
	confirming.value = null;
	if (item !== null) emit("delete", item);
}

function onKeydown(event: KeyboardEvent): void {
	if (event.key === ESCAPE_KEY) {
		event.stopPropagation();
		emit("close");
		return;
	}
	const input = searchEl.value?.inputRef ?? null;
	if (event.key !== SEARCH_KEY || event.target === input) return;
	event.preventDefault();
	input?.focus();
}
</script>

<template>
	<div v-if="open" class="cb-drawer-wrap drawer-root" @keydown="onKeydown">
		<div class="cb-drawer__scrim" @click="emit('close')" />
		<aside
			class="cb-drawer"
			role="dialog"
			:aria-label="t('dms_assistant.panel.drawer.title')"
		>
			<div class="cb-drawer__head">
				<h3>{{ t("dms_assistant.panel.drawer.title") }}</h3>
				<UButton
					size="xs"
					color="secondary"
					icon="i-ph-plus"
					:label="t('dms_assistant.panel.drawer.new')"
					@click="emit('new')"
				/>
				<UButton
					size="sm"
					color="neutral"
					variant="ghost"
					square
					icon="i-ph-x"
					:aria-label="t('dms_assistant.common.close')"
					@click="emit('close')"
				/>
			</div>
			<template v-if="!isEmpty">
				<div class="cb-drawer__search">
					<UIcon name="i-ph-magnifying-glass" class="cb-drawer__search-icon" />
					<UInput
						ref="searchEl"
						v-model="search"
						type="search"
						variant="none"
						size="xs"
						:ui="{ root: 'min-w-0 flex-1', base: 'p-0' }"
						:placeholder="t('dms_assistant.panel.drawer.search')"
						:aria-label="t('dms_assistant.panel.drawer.search')"
					/>
					<UKbd :value="SEARCH_KEY" size="sm" />
				</div>
				<div class="cb-drawer__list">
					<p v-if="groups.length === 0" class="cb-drawer__none">
						{{ t("dms_assistant.panel.drawer.no_match") }}
					</p>
					<template v-for="group in groups" :key="group.key">
						<span class="cb-drawer__group">
							{{ groupLabel(group.key, group.items.length) }}
						</span>
						<div
							v-for="item in group.items"
							:key="item.id"
							class="convo"
							:class="{ 'is-active': item.id === activeId }"
						>
							<DmsRowButton
								class="convo__open"
								@click="emit('select', item.id)"
							>
								<UIcon
									:name="scopeOf(item) === 'vibe' ? 'i-ph-code' : 'i-ph-hammer'"
									class="convo__mode"
									:data-mode="scopeOf(item)"
								/>
								<span class="convo__title">
									{{ item.title || t("dms_assistant.panel.new_conversation") }}
								</span>
								<span class="convo__time">{{ time(item) }}</span>
								<span class="convo__meta">
									<OriginBadge v-if="item.origin" :origin="item.origin" />
									<span
										v-if="(item.pendingApprovals ?? 0) > 0"
										class="convo__wait"
									>
										<UIcon name="i-ph-hand-palm" />
										{{
											t(
												"dms_assistant.panel.drawer.approvals_waiting",
												{ count: item.pendingApprovals ?? 0 },
												item.pendingApprovals ?? 0,
											)
										}}
									</span>
									<span
										v-else-if="(item.pendingQuestions ?? 0) > 0"
										class="convo__wait"
									>
										<UIcon name="i-ph-question" />
										{{ t("dms_assistant.panel.drawer.question_waiting") }}
									</span>
									<span v-else-if="item.isRunning" class="convo__run">
										<span class="spin-ai rounded-pill" />
										{{ t("dms_assistant.panel.drawer.working") }}
									</span>
									<template v-for="(part, index) in meta(item)" :key="index">
										<span class="convo__sep">·</span>
										{{ part }}
									</template>
								</span>
							</DmsRowButton>
							<UButton
								size="xs"
								color="neutral"
								variant="ghost"
								square
								icon="i-ph-trash"
								class="convo__delete"
								:aria-label="t('dms_assistant.panel.drawer.delete')"
								:title="t('dms_assistant.panel.drawer.delete')"
								@click="requestDelete(item)"
							/>
						</div>
					</template>
				</div>
			</template>
			<div v-else class="cb-drawer__empty">
				<DmsEmptyState
					icon="i-ph-sparkle"
					tone="secondary"
					:title="t('dms_assistant.panel.drawer.empty_title')"
					:description="t('dms_assistant.panel.drawer.empty_text')"
				>
					<template #actions>
						<UButton
							size="sm"
							color="secondary"
							icon="i-ph-plus"
							:label="t('dms_assistant.panel.drawer.start')"
							@click="emit('new')"
						/>
					</template>
				</DmsEmptyState>
			</div>
		</aside>
		<UModal
			:open="confirming !== null"
			:title="t('dms_assistant.panel.drawer.confirm_title')"
			@update:open="onConfirmOpenChange"
		>
			<template #body>
				<p class="cb-drawer__confirm">
					{{
						t("dms_assistant.panel.drawer.confirm_text", {
							title: confirming?.title ?? "",
						})
					}}
				</p>
			</template>
			<template #footer>
				<div class="cb-drawer__confirm-foot">
					<UButton
						color="neutral"
						variant="outline"
						:label="t('dms_assistant.common.cancel')"
						@click="confirming = null"
					/>
					<UButton
						color="error"
						:label="t('dms_assistant.panel.drawer.confirm_action')"
						@click="confirmDelete"
					/>
				</div>
			</template>
		</UModal>
	</div>
</template>

<style scoped>
.cb-drawer-wrap {
	position: absolute;
	inset: 0;
	z-index: 6;
	display: flex;
}

.cb-drawer__scrim {
	position: absolute;
	inset: 0;
	background: var(--dms-overlay);
}

.cb-drawer {
	position: relative;
	display: flex;
	flex-direction: column;
	width: calc(var(--spacing) * 82.5);
	max-width: 88%;
	height: 100%;
	border-right: var(--border-width-thin) solid var(--dms-border-top);
	background: var(--ui-bg-elevated);
	box-shadow: var(--dms-shadow-modal);
}

/* Matches the panel header it covers (see PanelHeader). */
.cb-drawer__head {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2);
	height: var(--ui-header-height);
	padding: 0 calc(var(--spacing) * 2) 0 calc(var(--spacing) * 3.5);
	border-bottom: var(--border-width-thin) solid var(--ui-border);
}

.cb-drawer__head h3 {
	margin: 0 auto 0 0;
	font-size: var(--text-md);
	font-weight: var(--font-weight-semibold);
}

.cb-drawer__search {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	margin: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3)
		calc(var(--spacing) * 1.5);
	padding: 0 calc(var(--spacing) * 1.5) 0 calc(var(--spacing) * 2);
	height: calc(var(--spacing) * 7.5);
	border: var(--border-width-thin) solid var(--ui-border-accented);
	border-radius: var(--radius-md);
	background: var(--dms-bg-field);
}

.cb-drawer__search:focus-within {
	border-color: var(--dms-assistant-line);
	color: var(--ui-assistant);
	box-shadow: var(--shadow-halo-sm);
}

:where(.cb-drawer__search:focus-within) > * {
	color: var(--ui-text);
}

.cb-drawer__search-icon {
	width: calc(var(--spacing) * 3.5);
	height: calc(var(--spacing) * 3.5);
	color: var(--ui-text-dimmed);
}

.cb-drawer__search :deep(input) {
	color: var(--ui-text-highlighted);
	font: inherit;
	font-size: var(--text-xs);
}

.cb-drawer__list {
	flex: 1;
	padding: calc(var(--spacing) * 1) calc(var(--spacing) * 2)
		calc(var(--spacing) * 2.5);
	overflow: auto;
}

.cb-drawer__group {
	display: block;
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 1.5)
		calc(var(--spacing) * 1.5);
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	letter-spacing: var(--tracking-widest);
	text-transform: uppercase;
	color: var(--ui-text-muted);
}

.cb-drawer__none {
	padding: calc(var(--spacing) * 4) calc(var(--spacing) * 1.5);
	font-size: var(--text-xs);
	color: var(--ui-text-muted);
}

.convo {
	position: relative;
	border-radius: var(--radius-md);
}

.convo:hover,
.convo:focus-within {
	background: var(--ui-bg-elevated);
}

.convo.is-active {
	background: var(--dms-assistant-tint);
}

.convo__open {
	font: inherit;
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto;
	gap: calc(var(--spacing) * 0.5) calc(var(--spacing) * 2);
	width: 100%;
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 9)
		calc(var(--spacing) * 2) calc(var(--spacing) * 2);
	border: 0;
	background: transparent;
	color: inherit;
	text-align: left;
	cursor: pointer;
}

.convo__mode {
	grid-row: span 2;
	width: calc(var(--spacing) * 3.75);
	height: calc(var(--spacing) * 3.75);
	margin-top: calc(var(--spacing) * 0.5);
	color: var(--dms-accent);
}

.convo__mode[data-mode="vibe"] {
	color: var(--ui-text-muted);
}

.convo__title {
	overflow: hidden;
	font-size: var(--text-xs);
	font-weight: var(--font-weight-semibold);
	text-overflow: ellipsis;
	white-space: nowrap;
	color: var(--ui-text-highlighted);
}

.convo__time {
	align-self: center;
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}

.convo__meta {
	grid-column: 2 / -1;
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0 calc(var(--spacing) * 1.5);
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-muted);
}

.convo__meta > .convo__sep:first-child {
	display: none;
}

.convo__sep {
	color: var(--ui-text-dimmed);
}

.convo__run {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.25);
	color: var(--ui-assistant);
}

.convo__wait {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1);
	color: var(--ui-warning);
}

.convo__delete {
	position: absolute;
	top: calc(var(--spacing) * 1.5);
	right: calc(var(--spacing) * 1.5);
	opacity: 0;
}

.convo:hover .convo__delete,
.convo:focus-within .convo__delete {
	opacity: 1;
}

.cb-drawer__empty {
	display: grid;
	flex: 1;
	place-content: center;
	padding: calc(var(--spacing) * 6);
}

.cb-drawer__confirm {
	margin: 0;
	font-size: var(--text-md);
	line-height: var(--leading-normal);
	color: var(--ui-text-muted);
}

.cb-drawer__confirm-foot {
	display: flex;
	justify-content: flex-end;
	gap: calc(var(--spacing) * 2);
	width: 100%;
}
</style>
