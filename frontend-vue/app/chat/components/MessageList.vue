<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import { useCopyFeedback } from "../composables/useCopyFeedback";
import { ACTIVITY_KINDS } from "../constants/run-status";
import { MESSAGE_ROLES } from "../constants/conversation";
import type {
	ConversationMessage,
	ErrorMessage,
	MessageAttachment,
	RunProgress,
	UserMessage,
} from "../types/conversation";
import type { PermissionRequestData } from "../types/permission";
import type { ChangeSetSummary } from "../types/protocol";
import { lastMatching } from "../utils/arrays";
import { formatBytes, isInlineImage } from "../utils/attachments";
import { formatTimeOfDay } from "../utils/format";
import { buildRenderItems, type RenderItem } from "../utils/render-items";
import {
	agentQuietMs,
	describeActivity,
	formatClock,
	isAgentQuiet,
	runElapsedMs,
} from "../utils/run-status";
import AnswerRecord from "./AnswerRecord.vue";
import ChangeSetCard from "./ChangeSetCard.vue";
import DataResultCard from "./DataResultCard.vue";
import MarkdownContent from "./MarkdownContent.vue";
import NoticeCard from "./NoticeCard.vue";
import PlanCard from "./PlanCard.vue";
import ToolCluster from "./ToolCluster.vue";
import TurnErrorCard from "./TurnErrorCard.vue";

interface Props {
	messages: ConversationMessage[];
	changeSets: Record<string, ChangeSetSummary>;
	busyChangeSetIds: ReadonlySet<string>;
	requests: PermissionRequestData[];
	isRunning: boolean;
	progress: RunProgress | null;
	nowMs: number;
	isStalled: boolean;
	stalledForMs: number;
}

interface Emits {
	retry: [];
	reconnect: [];
	stop: [];
	focusRequest: [requestId: string];
	undo: [changeSetId: string];
	redo: [changeSetId: string];
	review: [changeSetId: string];
	stopAutoFix: [];
	askAgain: [summary: string];
	runPlan: [];
	editPlan: [];
	savePrompt: [text: string];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t, locale } = useChatI18n();

const MS_PER_DAY = 86_400_000;
const { copiedId: copiedMessageId, copy } = useCopyFeedback();

const items = computed<RenderItem[]>(() => buildRenderItems(props.messages));

const lastToolsKey = computed<string | null>(
	() => lastMatching(items.value, (item) => item.kind === "tools")?.key ?? null,
);

const lastPlanKey = computed<string | null>(
	() => lastMatching(items.value, (item) => item.kind === "plan")?.key ?? null,
);

const lastErrorId = computed<string | null>(() => {
	const last = props.messages.at(-1);
	return last?.role === MESSAGE_ROLES.ERROR ? last.id : null;
});

const lastAutoFixId = computed<string | null>(() => {
	const notice = lastMatching(
		props.messages,
		(message) =>
			message.role === MESSAGE_ROLES.NOTICE &&
			message.notice.kind === "autofix",
	);
	return notice?.id ?? null;
});

const streamingMessageId = computed<string | null>(() => {
	if (!props.isRunning) return null;
	const last = props.messages.at(-1);
	return last?.role === MESSAGE_ROLES.ASSISTANT ? last.id : null;
});

const showActivity = computed<boolean>(() => {
	if (!props.isRunning) return false;
	if (props.progress?.activity !== ACTIVITY_KINDS.RESPONDING) return true;
	return props.messages.at(-1)?.role !== MESSAGE_ROLES.ASSISTANT;
});

const activityLabel = computed(() => describeActivity(props.progress, t));
const elapsedLabel = computed(() =>
	formatClock(runElapsedMs(props.progress, props.nowMs)),
);
const quietLabel = computed<string>(() => {
	if (!isAgentQuiet(props.progress, props.nowMs)) return "";
	return t("dms_assistant.panel.activity.quiet", {
		time: formatClock(agentQuietMs(props.progress, props.nowMs)),
	});
});

function dayLabel(dayMs: number): string {
	const today = new Date();
	today.setHours(0, 0, 0, 0);
	if (dayMs === today.getTime()) return t("dms_assistant.common.today");
	if (dayMs === today.getTime() - MS_PER_DAY)
		return t("dms_assistant.common.yesterday");
	return new Date(dayMs).toLocaleDateString(locale.value, {
		weekday: "short",
		day: "numeric",
		month: "short",
	});
}

function userMeta(message: UserMessage): string {
	const time = formatTimeOfDay(message.timestampMs, locale.value);
	return message.pagePath
		? `${message.pagePath.replace(/^\/+/, "")} · ${time}`
		: time;
}

function attachmentsOf(message: UserMessage): MessageAttachment[] {
	return message.attachments ?? [];
}

function canRetry(error: ErrorMessage): boolean {
	return !props.isRunning && error.id === lastErrorId.value;
}
</script>

<template>
	<ol class="message-list">
		<template v-for="item in items" :key="item.key">
			<li v-if="item.kind === 'separator'" class="cb-sep">
				{{ dayLabel(item.dayMs) }}
			</li>

			<li
				v-else-if="item.kind === 'tools'"
				class="message-item"
				data-role="tool"
			>
				<ToolCluster
					:tools="item.tools"
					:live="isRunning && item.key === lastToolsKey"
					:is-running="isRunning && item.key === lastToolsKey"
					:requests="requests"
					:now-ms="nowMs"
					@focus-request="(id) => emit('focusRequest', id)"
				/>
			</li>

			<li
				v-else-if="item.kind === 'plan'"
				class="message-item"
				data-role="plan"
			>
				<PlanCard
					:tool="item.tool"
					:can-run="!isRunning && item.key === lastPlanKey"
					@run="emit('runPlan')"
					@edit="emit('editPlan')"
				/>
			</li>

			<li
				v-else-if="item.kind === 'user' && item.message.role === 'user'"
				class="message-item cb-user"
				data-role="user"
			>
				<p v-if="item.message.content" class="message-bubble cb-user__bubble">
					{{ item.message.content }}
				</p>
				<ul
					v-if="attachmentsOf(item.message).length > 0"
					class="cb-user__files"
				>
					<li
						v-for="(att, index) in attachmentsOf(item.message)"
						:key="index"
						class="cb-att"
					>
						<img
							v-if="isInlineImage(att.mimeType) && att.dataUrl"
							:src="att.dataUrl"
							:alt="att.name"
							class="cb-att__thumb"
						/>
						<template v-else>
							<UIcon name="i-ph-file" class="cb-att__icon" />
							<span class="cb-att__name">{{ att.name }}</span>
							<span class="cb-att__size">{{ formatBytes(att.size) }}</span>
						</template>
					</li>
				</ul>
				<span class="cb-user__meta">
					<UButton
						v-if="item.message.content"
						size="xs"
						color="neutral"
						variant="ghost"
						square
						icon="i-ph-bookmark-simple"
						class="cb-user__save"
						:aria-label="t('dms_assistant.panel.save_prompt.action')"
						:title="t('dms_assistant.panel.save_prompt.action')"
						@click="emit('savePrompt', item.message.content)"
					/>
					<UIcon v-if="item.message.pagePath" name="i-ph-browser" />
					{{ userMeta(item.message) }}
				</span>
			</li>

			<li
				v-else-if="
					item.kind === 'assistant' && item.message.role === 'assistant'
				"
				class="message-item cb-ai"
				data-role="assistant"
			>
				<MarkdownContent
					class="message-bubble message-bubble-assistant cb-md"
					:content="item.message.content"
					:is-streaming="item.message.id === streamingMessageId"
				/>
				<div
					v-if="item.message.id !== streamingMessageId"
					class="cb-ai__actions"
				>
					<UButton
						size="xs"
						color="neutral"
						variant="ghost"
						:square="copiedMessageId !== item.message.id"
						:icon="
							copiedMessageId === item.message.id ? 'i-ph-check' : 'i-ph-copy'
						"
						:label="
							copiedMessageId === item.message.id
								? t('dms_assistant.common.copied')
								: undefined
						"
						:aria-label="
							t(
								copiedMessageId === item.message.id
									? 'dms_assistant.common.copied'
									: 'dms_assistant.panel.copy_answer',
							)
						"
						:title="
							t(
								copiedMessageId === item.message.id
									? 'dms_assistant.common.copied'
									: 'dms_assistant.panel.copy_answer',
							)
						"
						@click="copy(item.message.content, item.message.id)"
					/>
					<span class="cb-ai__meta">
						{{ formatTimeOfDay(item.message.timestampMs, locale) }}
					</span>
				</div>
			</li>

			<li
				v-else-if="item.kind === 'error' && item.message.role === 'error'"
				class="message-item"
				data-role="error"
			>
				<TurnErrorCard
					:error="item.message"
					:can-retry="canRetry(item.message)"
					@retry="emit('retry')"
				/>
			</li>

			<li
				v-else-if="item.kind === 'notice' && item.message.role === 'notice'"
				class="message-item"
				data-role="notice"
			>
				<NoticeCard
					:notice="item.message.notice"
					:can-stop-auto-fix="isRunning && item.message.id === lastAutoFixId"
					@stop-auto-fix="emit('stopAutoFix')"
					@ask-again="(summary) => emit('askAgain', summary)"
				/>
			</li>

			<li
				v-else-if="
					item.kind === 'change' &&
					item.message.role === 'change_set' &&
					changeSets[item.message.changeSetId]
				"
				class="message-item"
				data-role="change"
			>
				<ChangeSetCard
					:change-set="changeSets[item.message.changeSetId]"
					:is-busy="busyChangeSetIds.has(item.message.changeSetId)"
					@undo="emit('undo', item.message.changeSetId)"
					@redo="emit('redo', item.message.changeSetId)"
					@review="emit('review', item.message.changeSetId)"
				/>
			</li>

			<li
				v-else-if="
					item.kind === 'answers' && item.message.role === 'question_answer'
				"
				class="message-item"
				data-role="answers"
			>
				<AnswerRecord :answers="item.message.answers" />
			</li>

			<li
				v-else-if="item.kind === 'data' && item.message.role === 'data_result'"
				class="message-item"
				data-role="data-result"
			>
				<DataResultCard :content="item.message.content" />
			</li>
		</template>

		<li v-if="isStalled" class="message-item" data-role="status">
			<div class="run-stalled" role="alert">
				<UIcon name="i-ph-wifi-slash" class="run-stalled__icon" />
				<span>
					{{
						t("dms_assistant.panel.activity.stalled", {
							time: formatClock(stalledForMs),
						})
					}}
				</span>
				<UButton
					size="xs"
					color="neutral"
					variant="outline"
					:label="t('dms_assistant.panel.connection.reconnect')"
					@click="emit('reconnect')"
				/>
				<UButton
					size="xs"
					color="neutral"
					variant="ghost"
					:label="t('dms_assistant.panel.composer.stop')"
					@click="emit('stop')"
				/>
			</div>
		</li>
		<li v-else-if="showActivity" class="message-item" data-role="status">
			<div class="cb-thinking thinking" aria-live="polite">
				<span class="cb-thinking__dots" aria-hidden="true">
					<i class="rounded-pill" />
					<i class="rounded-pill" />
					<i class="rounded-pill" />
				</span>
				<span class="thinking-label">{{ activityLabel }}</span>
				<span v-if="quietLabel" class="thinking-quiet">{{ quietLabel }}</span>
				<span class="thinking-clock">{{ elapsedLabel }}</span>
			</div>
		</li>
	</ol>
</template>

<style scoped>
.message-list {
	display: flex;
	flex-direction: column;
	gap: calc(var(--spacing) * 3.5);
	margin: 0;
	padding: calc(var(--spacing) * 4) calc(var(--spacing) * 3.5)
		calc(var(--spacing) * 5);
	list-style: none;
}

.message-item {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: calc(var(--spacing) * 1.5);
	min-width: 0;
}

.cb-sep {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2.5);
	color: var(--ui-text-dimmed);
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	letter-spacing: var(--tracking-widest);
	text-transform: uppercase;
}

.cb-sep::before,
.cb-sep::after {
	content: "";
	flex: 1;
	height: 1px;
	background: var(--ui-border);
}

.cb-user {
	align-self: flex-end;
	justify-items: end;
	max-width: 86%;
	gap: calc(var(--spacing) * 1);
}

.message-bubble {
	margin: 0;
	overflow-wrap: anywhere;
}

.cb-user__bubble {
	padding: calc(var(--spacing) * 2.25) calc(var(--spacing) * 3);
	border: var(--border-width-thin) solid var(--ui-border);
	border-radius: var(--radius-xl) var(--radius-xl) var(--radius-sm)
		var(--radius-xl);
	background: var(--ui-bg-accented);
	color: var(--ui-text-highlighted);
	font-size: var(--text-sm);
	line-height: var(--leading-normal);
	white-space: pre-wrap;
}

.cb-user__meta,
.cb-ai__meta {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}

@media (hover: hover) {
	.cb-user__save {
		opacity: 0;
		transition: opacity 150ms;
	}

	.cb-user:hover .cb-user__save,
	.cb-user__save:focus-visible {
		opacity: 1;
	}
}

.cb-user__files {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: calc(var(--spacing) * 1.5);
	margin: 0;
	padding: 0;
	list-style: none;
}

.cb-att {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	max-width: calc(var(--spacing) * 55);
	padding: calc(var(--spacing) * 1) calc(var(--spacing) * 2);
	border: var(--dms-card-border-width) solid var(--ui-border);
	border-radius: var(--dms-radius-card);
	background: var(--dms-surface-card);
	font-size: var(--text-xs);
	color: var(--ui-text-toned);
}

.cb-att:has(.cb-att__thumb) {
	padding: 0;
	overflow: hidden;
}

.cb-att__thumb {
	max-width: calc(var(--spacing) * 45);
	max-height: calc(var(--spacing) * 45);
	object-fit: contain;
}

.cb-att__icon {
	width: calc(var(--spacing) * 3.5);
	height: calc(var(--spacing) * 3.5);
	color: var(--ui-text-muted);
}

.cb-att__name {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.cb-att__size {
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}

.message-bubble-assistant {
	color: var(--ui-text-toned);
	font-size: var(--text-sm);
	line-height: var(--leading-relaxed);
}

.cb-ai__actions {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 0.5);
	margin-top: calc(var(--spacing) * -1);
	color: var(--ui-text-dimmed);
	opacity: 0;
	transition: opacity 120ms;
}

.message-item:hover .cb-ai__actions,
.cb-ai__actions:focus-within {
	opacity: 1;
}

@media (hover: none) {
	.cb-ai__actions {
		opacity: 1;
	}
}

.cb-thinking {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2.5);
	color: var(--ui-text-muted);
	font-size: var(--text-md);
}

.cb-thinking__dots {
	display: inline-flex;
	gap: calc(var(--spacing) * 1);
}

.cb-thinking__dots i {
	width: calc(var(--spacing) * 1.5);
	height: calc(var(--spacing) * 1.5);
	background: var(--ui-assistant);
	animation: dms-assistant-bounce 1.1s ease-in-out infinite;
}

.cb-thinking__dots i:nth-child(2) {
	animation-delay: 0.15s;
}

.cb-thinking__dots i:nth-child(3) {
	animation-delay: 0.3s;
}

.thinking-quiet {
	color: var(--ui-text-toned);
	font-size: var(--text-xs);
}

.thinking-clock {
	margin-left: auto;
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}

.run-stalled {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: calc(var(--spacing) * 2);
	padding: calc(var(--spacing) * 2.25) calc(var(--spacing) * 3);
	border: var(--border-width-thin) solid var(--dms-warning-line);
	border-radius: var(--radius-lg);
	background: var(--dms-warning-tint);
	font-size: var(--text-xs);
	color: var(--ui-text-toned);
}

.run-stalled__icon {
	width: calc(var(--spacing) * 3.75);
	height: calc(var(--spacing) * 3.75);
	color: var(--ui-warning);
}

.run-stalled span {
	flex: 1 1 180px;
}

@keyframes dms-assistant-bounce {
	0%,
	80%,
	100% {
		transform: translateY(0);
		opacity: 0.45;
	}

	40% {
		transform: translateY(-4px);
		opacity: 1;
	}
}
</style>
