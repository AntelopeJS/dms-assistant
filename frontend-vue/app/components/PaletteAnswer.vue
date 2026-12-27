<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted } from "vue";
import MessageList from "../chat/components/MessageList.vue";
import { useChatI18n } from "../chat/composables/useChatI18n";
import { usePaletteTurn } from "../chat/composables/usePaletteTurn";
import { useRunClock } from "../chat/composables/useRunClock";
import { MESSAGE_ROLES } from "../chat/constants/conversation";
import { providerDisplayName } from "../chat/utils/providers";
import { isRunStalled } from "../chat/utils/run-status";
import {
	ASSISTANT_SESSION_KEY,
	type AssistantSession,
} from "../runtime/assistant-session";

interface Props {
	/** The question the palette submitted, trimmed. */
	prompt: string;
	/** Closes the palette. */
	close: () => void;
}

const props = defineProps<Props>();
/** A read-only answer changes no file: no change set is ever being undone. */
const NO_BUSY_CHANGE_SETS: ReadonlySet<string> = new Set();
const { t } = useChatI18n();
const sessionRef = inject(ASSISTANT_SESSION_KEY, null);
/** Read once: a palette answer belongs to the session it was asked in. */
const session: AssistantSession | null = sessionRef?.value ?? null;

const turn =
	session === null
		? null
		: usePaletteTurn({
				transport: session.chat,
				prompt: props.prompt,
				getPagePath: () => session.currentPage.value?.path,
			});
const releaseStream = session?.holdStream() ?? (() => undefined);

const isRunning = computed(() => turn?.conversation.isRunning.value === true);
const nowMs = useRunClock(isRunning);
const answer = computed(
	() =>
		turn?.conversation.messages.value.filter(
			(message) => message.role !== MESSAGE_ROLES.USER,
		) ?? [],
);
const isStalled = computed(
	() =>
		turn !== null &&
		turn.conversation.isTurnInFlight.value &&
		turn.channel.isConnected.value &&
		isRunStalled(turn.conversation.lastEventAtMs.value, nowMs.value),
);
const isWaiting = computed(() => turn?.isWaitingForUser.value === true);
const refusedAgent = computed(() => {
	if (turn === null || !turn.isRefused.value) return null;
	const { provider, providers } = turn.settings.value;
	return providerDisplayName(t, providers, provider);
});
const isStarting = computed(
	() => turn !== null && answer.value.length === 0 && !isWaiting.value,
);

function continueInAssistant(): void {
	if (session === null || turn === null) return;
	if (turn.isRefused.value) {
		props.close();
		session.startConversation(props.prompt);
		return;
	}
	turn.handOff();
	props.close();
	session.openConversation(turn.conversationId);
}

onMounted(() => turn?.start());

onBeforeUnmount(() => {
	turn?.stop();
	releaseStream();
});
</script>

<template>
	<div class="dms-assistant-palette-answer dms-assistant-chat-tokens">
		<p v-if="turn === null" class="dms-assistant-palette-answer__note">
			{{ t("dms_assistant.panel.palette.answer.not_running") }}
		</p>
		<p
			v-else-if="refusedAgent !== null"
			class="dms-assistant-palette-answer__note"
		>
			{{
				t("dms_assistant.panel.palette.answer.no_read_only", {
					agent: refusedAgent,
				})
			}}
		</p>
		<template v-else>
			<p class="dms-assistant-palette-answer__mode">
				<UIcon name="i-ph-eye" />
				{{ t("dms_assistant.panel.palette.answer.read_only") }}
			</p>
			<p
				v-if="isStarting"
				class="dms-assistant-palette-answer__progress"
				role="status"
			>
				<span class="spin-ai rounded-pill" />
				{{
					turn.channel.isConnected.value
						? t("dms_assistant.panel.palette.answer.thinking")
						: t("dms_assistant.panel.status.connecting")
				}}
			</p>
			<MessageList
				v-else
				class="dms-assistant-palette-answer__stream"
				:messages="answer"
				:change-sets="turn.conversation.changeSets.value"
				:busy-change-set-ids="NO_BUSY_CHANGE_SETS"
				:requests="turn.permissions.queue.value"
				:is-running="isRunning"
				:progress="turn.conversation.progress.value"
				:now-ms="nowMs"
				:is-stalled="isStalled"
				:stalled-for-ms="nowMs - turn.conversation.lastEventAtMs.value"
				@retry="turn.conversation.retry"
				@reconnect="turn.channel.reconnect"
				@stop="turn.conversation.interrupt"
				@focus-request="continueInAssistant"
				@run-plan="continueInAssistant"
				@edit-plan="continueInAssistant"
			/>
			<p
				v-if="isWaiting"
				class="dms-assistant-palette-answer__waiting"
				role="alert"
			>
				<UIcon name="i-ph-hand-palm" />
				{{ t("dms_assistant.panel.palette.answer.waiting") }}
			</p>
		</template>
		<div class="dms-assistant-palette-answer__actions">
			<UButton
				v-if="turn !== null"
				size="sm"
				color="secondary"
				:variant="isWaiting ? 'solid' : 'soft'"
				icon="i-ph-sidebar-simple"
				:label="t('dms_assistant.panel.palette.answer.continue')"
				@click="continueInAssistant"
			/>
			<UButton
				size="sm"
				color="neutral"
				variant="ghost"
				:label="t('dms_assistant.panel.palette.answer.close')"
				@click="props.close()"
			/>
		</div>
	</div>
</template>

<style scoped>
.dms-assistant-palette-answer {
	display: flex;
	flex-direction: column;
	gap: calc(var(--spacing) * 2.5);
	font-size: var(--text-md);
}

.dms-assistant-palette-answer__mode,
.dms-assistant-palette-answer__progress,
.dms-assistant-palette-answer__waiting {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	margin: 0;
	font-size: var(--text-xs);
	color: var(--ui-text-muted);
}

.dms-assistant-palette-answer__waiting {
	color: var(--ui-warning);
	font-weight: var(--font-weight-medium);
}

.dms-assistant-palette-answer__stream {
	max-height: min(46vh, 420px);
	overflow-y: auto;
}

/* The palette's frame already names the assistant. */
.dms-assistant-palette-answer__stream :deep(.cb-who) {
	display: none;
}

.dms-assistant-palette-answer__note {
	margin: 0;
	color: var(--ui-text-muted);
}

.dms-assistant-palette-answer__actions {
	display: flex;
	flex-wrap: wrap;
	gap: calc(var(--spacing) * 1.5);
}
</style>
