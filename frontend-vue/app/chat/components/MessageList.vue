<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import { useCopyFeedback } from "../composables/useCopyFeedback";
import { ACTIVITY_KINDS } from "../constants/run-status";
import { MESSAGE_ROLES } from "../constants/conversation";
import type {
	ConversationMessage,
	ErrorMessage,
	RunProgress,
} from "../types/conversation";
import type { PermissionRequestData } from "../types/permission";
import type { ChangeSetSummary } from "../types/protocol";
import { lastMatching } from "../utils/arrays";
import { buildRenderItems, type RenderItem } from "../utils/render-items";
import {
	agentQuietMs,
	describeActivity,
	formatClock,
	isAgentQuiet,
	runElapsedMs,
} from "../utils/run-status";
import AnswerRecord from "./AnswerRecord.vue";
import AssistantMessageItem from "./AssistantMessageItem.vue";
import ChangeSetCard from "./ChangeSetCard.vue";
import DataResultCard from "./DataResultCard.vue";
import NoticeCard from "./NoticeCard.vue";
import PlanCard from "./PlanCard.vue";
import ToolCluster from "./ToolCluster.vue";
import TurnErrorCard from "./TurnErrorCard.vue";
import UserMessageItem from "./UserMessageItem.vue";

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
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t, locale } = useChatI18n();

const MS_PER_DAY = 86_400_000;
const { copiedId: copiedMessageId, copy } = useCopyFeedback();

const items = computed<RenderItem[]>((previous) =>
	buildRenderItems(props.messages, previous),
);

const liveToolsKey = computed<string | null>(() => {
	if (!props.isRunning) return null;
	return (
		lastMatching(items.value, (item) => item.kind === "tools")?.key ?? null
	);
});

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
					:live="item.key === liveToolsKey"
					:is-running="item.key === liveToolsKey"
					:requests="requests"
					:now-ms="item.key === liveToolsKey ? nowMs : 0"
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

			<UserMessageItem
				v-else-if="item.kind === 'user' && item.message.role === 'user'"
				class="message-item cb-user"
				:message="item.message"
			/>

			<AssistantMessageItem
				v-else-if="
					item.kind === 'assistant' && item.message.role === 'assistant'
				"
				class="message-item"
				:message="item.message"
				:is-streaming="item.message.id === streamingMessageId"
				:is-copied="item.message.id === copiedMessageId"
				@copy="copy(item.message.content, item.message.id)"
			/>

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
	margin: 0;
	padding: calc(var(--spacing) * 4) calc(var(--spacing) * 3.5)
		calc(var(--spacing) * 5);
	list-style: none;
}

.message-list > * + * {
	margin-top: calc(var(--spacing) * 3.5);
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
	justify-items: end;
	width: fit-content;
	max-width: 86%;
	margin-inline-start: auto;
	gap: calc(var(--spacing) * 1);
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
