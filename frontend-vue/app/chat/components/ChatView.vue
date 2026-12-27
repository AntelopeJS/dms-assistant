<script setup lang="ts">
import {
	computed,
	nextTick,
	onBeforeUnmount,
	onMounted,
	ref,
	watch,
} from "vue";
import { z } from "zod";
import type { ChatTransport } from "../../runtime/chat-transport";
import type { MockupRuns } from "../../runtime/mockup-runs";
import type {
	PanelIntent,
	PanelIntents,
	StartConversationIntent,
} from "../../runtime/panel-intents";
import {
	useChangeSetActions,
	type ChatApi,
} from "../composables/useChangeSetActions";
import { useChatChannel } from "../composables/useChatChannel";
import { useChatI18n } from "../composables/useChatI18n";
import { useConversation } from "../composables/useConversation";
import { useComposerLabels } from "../composables/useComposerLabels";
import {
	persistConversationId,
	resolveConversationId,
} from "../composables/useConversationId";
import { useConversationList } from "../composables/useConversationList";
import { useConversationMode } from "../composables/useConversationMode";
import { useFollowScroll } from "../composables/useFollowScroll";
import { useMockupIntents } from "../composables/useMockupIntents";
import { usePermissionQueue } from "../composables/usePermissionQueue";
import { useQuestionQueue } from "../composables/useQuestionQueue";
import { useQueueActions } from "../composables/useQueueActions";
import { useRunClock } from "../composables/useRunClock";
import { useSettings } from "../composables/useSettings";
import { useStatusLine } from "../composables/useStatusLine";
import {
	ACTIVITY_PAGE_PATH,
	CHANGE_SET_QUERY_KEY,
	CHANGES_PAGE_PATH,
	CLIENT_MESSAGE_TYPES,
	RUN_ERROR_CODES,
	SERVER_EVENT_TYPES,
	SETTINGS_PAGE_PATH,
} from "../constants/protocol";
import { MESSAGE_ROLES } from "../constants/conversation";
import type { ConversationSummary, CurrentPage } from "../types/conversation";
import type { ExpiredRequest } from "../types/permission";
import type { AssistantMode, UserTurnExtras } from "../types/protocol";
import type { QuestionReply } from "../types/question";
import type { PendingAttachment } from "../utils/attachments";
import { changingBlock } from "../utils/block-target";
import type { AssistantAccess } from "../utils/access";
import { newUuid } from "../utils/ids";
import {
	type MockupRequest,
	mockupRequestMessage,
} from "../utils/mockup-requests";
import { findProvider, providerDisplayName } from "../utils/providers";
import { isRunStalled } from "../utils/run-status";
import { latestTodos } from "../utils/todos";
import { parseEvent, type WireEnvelope } from "../utils/wire-envelope";
import AccessLine from "./AccessLine.vue";
import ApprovalDock from "./ApprovalDock.vue";
import ChatToast from "./ChatToast.vue";
import BlockOutline from "./BlockOutline.vue";
import ChatEmpty from "./ChatEmpty.vue";
import Composer from "./Composer.vue";
import ConnectionBanner from "./ConnectionBanner.vue";
import ConversationDrawer from "./ConversationDrawer.vue";
import MessageList from "./MessageList.vue";
import PanelHeader from "./PanelHeader.vue";
import QuestionDock from "./QuestionDock.vue";
import QueueDock from "./QueueDock.vue";
import ProviderNotice from "./ProviderNotice.vue";
import StepsDock from "./StepsDock.vue";
import UndoConflictModal from "./UndoConflictModal.vue";

interface Props {
	/** The chat's side of the tab's stream, which the dashboard owns. */
	transport: ChatTransport;
	intents: PanelIntents;
	/** Where a build or a comment run is recorded once it is sent. */
	runs: Pick<MockupRuns, "begin">;
	page: CurrentPage | null;
	/** Whether Analyst may propose dashboard actions the user confirms. */
	canAct: boolean;
	/** What the DMS says of the user's assistant access, `null` until it answers. */
	access: AssistantAccess | null;
	/** The sidecar is coming back up: the transcript stays, under a banner. */
	isReviving: boolean;
	api: ChatApi | null;
	/** The assistant modes the signed-in user may run. */
	modes: readonly AssistantMode[];
}

interface Emits {
	navigate: [path: string];
}

interface FocusableComposer {
	focus: () => void;
	setDraft: (text: string) => void;
}

interface FocusableDock {
	focusRequest: (requestId: string) => void;
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const HISTORY_KEY = "j";
const ESCAPE_KEY = "Escape";
const NAVIGATION_TARGETS = {
	changes: CHANGES_PAGE_PATH,
	activity: ACTIVITY_PAGE_PATH,
	settings: SETTINGS_PAGE_PATH,
} as const;

const CONVERSATION_CLOSED_SCHEMA = z.object({ message: z.string().optional() });
const CONVERSATION_REFUSED_SCHEMA = z.object({
	code: z.literal(RUN_ERROR_CODES.CONVERSATION_REFUSED),
	error: z.string(),
});

const activeId = ref(resolveConversationId());
const channel = useChatChannel({
	transport: props.transport,
	getConversationId: () => activeId.value,
});
const queueOptions = {
	activeId,
	send: channel.send,
	onMessage: channel.onMessage,
};
const permissions = usePermissionQueue(queueOptions);
const questions = useQuestionQueue(queueOptions);
const conversation = useConversation({
	...queueOptions,
	getPagePath: () => props.page?.path,
});
const list = useConversationList({
	send: channel.send,
	onMessage: channel.onMessage,
});
const { settings, isLoaded: isSettingsLoaded } = useSettings({
	onMessage: channel.onMessage,
});
const mode = useConversationMode({
	activeId,
	mode: conversation.mode,
	settings,
	modes: () => props.modes,
	send: channel.send,
});
const queueActions = useQueueActions({
	activeId,
	queued: conversation.queued,
	send: channel.send,
});
const changeSetActions = useChangeSetActions({
	activeId,
	changeSets: conversation.changeSets,
	send: channel.send,
	api: props.api,
});

const isDrawerOpen = ref(false);
const nowMs = useRunClock(computed(() => true));
const composerRef = ref<FocusableComposer | null>(null);
const approvalDockRef = ref<FocusableDock | null>(null);
const scrollEl = ref<HTMLElement | null>(null);
const { follow } = useFollowScroll(scrollEl);

const isConnected = channel.isConnected;
const isRunning = conversation.isRunning;
const pendingCount = computed(
	() => permissions.queue.value.length + questions.queue.value.length,
);
const isStalled = computed(
	() =>
		conversation.isTurnInFlight.value &&
		isConnected.value &&
		isRunStalled(conversation.lastEventAtMs.value, nowMs.value),
);
const todos = computed(() => latestTodos(conversation.messages.value));
const mockup = useMockupIntents({
	activeId,
	isRunning,
	newConversation,
	setDraft,
});
const outlinedBlock = computed(() =>
	changingBlock(
		conversation.messages.value,
		isRunning.value,
		props.page?.path ?? null,
	),
);
const agentName = computed(() =>
	providerDisplayName(t, settings.value.providers, settings.value.provider),
);
const providerStatus = computed(() =>
	findProvider(settings.value.providers, settings.value.provider),
);
const providerProblem = computed(
	() => providerStatus.value?.available === false,
);

const title = computed(
	() =>
		list.conversations.value.find((item) => item.id === activeId.value)
			?.title || t("dms_assistant.panel.new_conversation"),
);

const { status, statusLabel } = useStatusLine(t, {
	isConnected,
	connectionStatus: channel.connectionStatus,
	pendingCount,
	isRunning,
	progress: conversation.progress,
	nowMs,
	agentName,
	model: conversation.model,
});

const isNewConversation = computed(
	() => conversation.messages.value.length === 0,
);
const hasQuestion = computed(() => questions.queue.value.length > 0);

const { usageLabel, placeholder, isUnavailable } = useComposerLabels(t, {
	isConnected,
	isRunning,
	isBuilder: mode.isBuilder,
	hasQuestion,
	isNew: isNewConversation,
	usage: conversation.usage,
	access: () => props.access,
});

const isEmpty = computed(
	() => conversation.messages.value.length === 0 && !isRunning.value,
);

/** The server's reason the conversation this tab had open is closed, until the next switch. */
const closedNotice = ref<string | null>(null);

function switchConversation(id: string): void {
	closedNotice.value = null;
	follow();
	isDrawerOpen.value = false;
	if (id === activeId.value) return;
	activeId.value = id;
	persistConversationId(id);
	conversation.reset();
	permissions.clear();
	questions.clear();
	channel.reidentify();
}

function newConversation(): void {
	switchConversation(newUuid());
}

function deleteConversation(item: ConversationSummary): void {
	if (item.isRunning === true)
		channel.send({
			type: CLIENT_MESSAGE_TYPES.INTERRUPT_TURN,
			conversationId: item.id,
		});
	list.remove(item);
	if (item.id === activeId.value) newConversation();
}

function openDrawer(): void {
	list.refresh();
	isDrawerOpen.value = true;
}

function navigate(path: string): void {
	emit("navigate", path);
}

function reviewChangeSet(changeSetId: string): void {
	const query = new URLSearchParams({ [CHANGE_SET_QUERY_KEY]: changeSetId });
	navigate(`${CHANGES_PAGE_PATH}?${query.toString()}`);
}

function sendUserMessage(
	...args: Parameters<typeof conversation.sendUserMessage>
): void {
	follow();
	conversation.sendUserMessage(...args);
}

function submit(
	content: string,
	attachments: PendingAttachment[],
	includePage: boolean,
): void {
	const extras: UserTurnExtras = mode.isBuilder.value
		? { ...mockup.takeFocusBlock() }
		: {};
	if (!includePage) extras.includePageContext = false;
	sendUserMessage(content, attachments, extras);
}

function answerQuestions(requestId: string, replies: QuestionReply[]): void {
	const records = questions.respond(requestId, replies);
	if (records !== null) conversation.recordAnswers(records);
}

function stopTurn(): void {
	conversation.interrupt();
}

function stopAutoFix(): void {
	channel.send({
		type: CLIENT_MESSAGE_TYPES.STOP_AUTOFIX,
		conversationId: activeId.value,
	});
}

function askAgain(summary: string): void {
	sendUserMessage(
		t("dms_assistant.panel.approvals.ask_again_message", { summary }),
	);
}

function askAgainExpired(request: ExpiredRequest): void {
	permissions.dismissExpired(request.requestId);
	askAgain(request.summary);
}

function runPlan(): void {
	mode.setMode("normal");
	const planRequest = permissions.queue.value.find(
		(request) => request.item.type === "plan",
	);
	if (planRequest !== undefined) {
		permissions.respond(planRequest.requestId, { decision: "allow_once" });
		return;
	}
	sendUserMessage(t("dms_assistant.panel.plan.go_ahead"));
}

function setDraft(text: string): void {
	composerRef.value?.setDraft(text);
}

/** Runs `run` once the stream is up, if still here. */
function whenConnected(run: () => void): void {
	const conversationId = activeId.value;
	const apply = (): void => {
		if (activeId.value === conversationId) run();
	};
	if (isConnected.value) return apply();
	const stop = watch(isConnected, (connected) => {
		if (!connected) return;
		stop();
		apply();
	});
}

function startConversation(intent: StartConversationIntent): void {
	newConversation();
	const { prompt = "", mode: next } = intent;
	const sends = intent.send === true && prompt !== "";
	if (next !== undefined || sends)
		whenConnected(() => {
			if (next !== undefined) mode.setMode(next);
			if (sends) sendUserMessage(prompt);
		});
	if (sends) return;
	if (prompt) void nextTick(() => setDraft(prompt));
	else void nextTick(() => composerRef.value?.focus());
}

/** Sends a build or a comment run in a new conversation; its steps show in the chat like any turn's. */
function sendMockupRequest(request: MockupRequest): void {
	newConversation();
	const conversationId = activeId.value;
	const message = mockupRequestMessage(request, t);
	whenConnected(() => {
		sendUserMessage(message);
		props.runs.begin(
			{ mockup: request.mockup, source: request.kind },
			conversationId,
		);
	});
}

const INTENT_HANDLERS: Record<
	PanelIntent["kind"],
	(intent: PanelIntent) => void
> = {
	open: (intent) => {
		if (intent.kind === "open") switchConversation(intent.conversationId);
	},
	start: (intent) => {
		if (intent.kind === "start") startConversation(intent);
	},
	prompt: (intent) => {
		if (intent.kind === "prompt") mockup.takePrompt(intent);
	},
	build: (intent) => {
		if (intent.kind === "build") sendMockupRequest(intent);
	},
	"resolve-comments": (intent) => {
		if (intent.kind === "resolve-comments") sendMockupRequest(intent);
	},
	focus: () => void nextTick(() => composerRef.value?.focus()),
	approvals: () => {
		const first = permissions.queue.value[0];
		if (first !== undefined) {
			approvalDockRef.value?.focusRequest(first.requestId);
			return;
		}
		openDrawer();
		isAwaitingApprovals = true;
	},
};

let isAwaitingApprovals = false;

watch(isDrawerOpen, (isOpen) => {
	if (!isOpen) isAwaitingApprovals = false;
});

watch(
	() => permissions.queue.value.length,
	(count) => {
		if (count > 0 && isAwaitingApprovals) isDrawerOpen.value = false;
	},
);

watch(
	() => props.intents.pending.value,
	() => {
		const intent = props.intents.take();
		if (intent !== null) INTENT_HANDLERS[intent.kind](intent);
	},
	{ immediate: true },
);

function isHistoryCombo(event: KeyboardEvent): boolean {
	return (
		(event.metaKey || event.ctrlKey) &&
		!event.shiftKey &&
		event.key.toLowerCase() === HISTORY_KEY
	);
}

function onDocumentKeydown(event: KeyboardEvent): void {
	if (!isHistoryCombo(event)) return;
	event.preventDefault();
	if (isDrawerOpen.value) isDrawerOpen.value = false;
	else openDrawer();
}

function onPanelKeydown(event: KeyboardEvent): void {
	if (event.key !== ESCAPE_KEY || event.defaultPrevented) return;
	if (event.isComposing) return;
	if (isDrawerOpen.value) {
		isDrawerOpen.value = false;
		return;
	}
	if (isRunning.value) stopTurn();
}

function refreshListAfterTurn(envelope: WireEnvelope): void {
	if (!isDrawerOpen.value) return;
	if (envelope.type === SERVER_EVENT_TYPES.RUN_DONE) list.refresh();
}

channel.onMessage(refreshListAfterTurn);

function leaveClosedConversation(envelope: WireEnvelope): void {
	if (envelope.type !== SERVER_EVENT_TYPES.CONVERSATION_CLOSED) return;
	if (envelope.conversationId !== activeId.value) return;
	newConversation();
	closedNotice.value =
		parseEvent(CONVERSATION_CLOSED_SCHEMA, envelope)?.message ?? null;
}

channel.onMessage(leaveClosedConversation);

/**
 * The conversation this browser kept belongs to someone else, such as the
 * person who signed in before: every message to it would be refused. The one
 * that was, right before the error, goes back to the composer.
 */
function leaveRefusedConversation(envelope: WireEnvelope): void {
	if (envelope.type !== SERVER_EVENT_TYPES.RUN_ERROR) return;
	if (envelope.conversationId !== activeId.value) return;
	const refusal = parseEvent(CONVERSATION_REFUSED_SCHEMA, envelope);
	if (refusal === null) return;
	const beforeError = conversation.messages.value.at(-2);
	newConversation();
	closedNotice.value = refusal.error;
	if (beforeError?.role === MESSAGE_ROLES.USER) setDraft(beforeError.content);
}

channel.onMessage(leaveRefusedConversation);

/**
 * The DMS mounts the panel open on a reload, often before the tab's stream
 * is up: the list (and the chat's title) is asked for again once it is.
 */
function refreshListOnConnect(connected: boolean): void {
	if (connected) list.refresh();
}

watch(isConnected, refreshListOnConnect);

onMounted(() => {
	document.addEventListener("keydown", onDocumentKeydown);
	list.refresh();
});

onBeforeUnmount(() => {
	document.removeEventListener("keydown", onDocumentKeydown);
});
</script>

<template>
	<main class="chat-view" @keydown="onPanelKeydown">
		<PanelHeader
			:title="title"
			:status="status"
			:status-label="statusLabel"
			:rules="permissions.rules.value"
			:has-builder="modes.includes('builder')"
			@history="openDrawer"
			@new-chat="newConversation"
			@navigate="(target) => navigate(NAVIGATION_TARGETS[target])"
			@revoke-rule="permissions.revokeRule"
		/>

		<AccessLine
			v-if="access"
			:access="access"
			:providers="settings.providers"
			@open="navigate"
		/>

		<ConnectionBanner
			:status="channel.connectionStatus.value"
			:is-reviving="isReviving"
			@reconnect="channel.reconnect"
		/>

		<section
			ref="scrollEl"
			class="chat-view-body"
			:class="{ 'is-dimmed': !isConnected }"
		>
			<ChatEmpty
				v-if="isEmpty"
				:page="page"
				:scope="mode.current.value.generationMode"
				:assistant="mode.current.value.assistant"
				:can-act="canAct"
				:access="access"
				@suggest="setDraft"
				@open-access="navigate"
			/>
			<MessageList
				v-else
				:messages="conversation.messages.value"
				:change-sets="conversation.changeSets.value"
				:busy-change-set-ids="changeSetActions.busyIds.value"
				:requests="permissions.queue.value"
				:is-running="isRunning"
				:progress="conversation.progress.value"
				:now-ms="nowMs"
				:is-stalled="isStalled"
				:stalled-for-ms="nowMs - conversation.lastEventAtMs.value"
				@retry="conversation.retry"
				@reconnect="channel.reconnect"
				@stop="stopTurn"
				@focus-request="(id) => approvalDockRef?.focusRequest(id)"
				@undo="changeSetActions.undo"
				@redo="changeSetActions.redo"
				@review="reviewChangeSet"
				@stop-auto-fix="stopAutoFix"
				@ask-again="askAgain"
				@run-plan="runPlan"
				@edit-plan="setDraft(t('dms_assistant.panel.plan.edit_prefix'))"
			/>
			<ProviderNotice
				v-if="providerProblem"
				:agent-name="agentName"
				:reason="providerStatus?.reason ?? ''"
				:code="providerStatus?.code"
				:sign-in-command="providerStatus?.signInCommand"
				:npm-package="providerStatus?.npmPackage"
				@open-settings="navigate(SETTINGS_PAGE_PATH)"
			/>
		</section>

		<div class="cb__dock">
			<ApprovalDock
				ref="approvalDockRef"
				:requests="permissions.queue.value"
				:expired="permissions.expired.value"
				:rules="permissions.rules.value"
				:now-ms="nowMs"
				:timeout-minutes="settings.requestTimeoutMinutes"
				:is-history-open="isDrawerOpen"
				@answer="permissions.respond"
				@deny-all="permissions.denyAll"
				@revoke-rule="permissions.revokeRule"
				@ask-again="askAgainExpired"
				@dismiss-expired="permissions.dismissExpired"
			/>
			<QuestionDock
				v-if="questions.queue.value[0]"
				:request="questions.queue.value[0]"
				:now-ms="nowMs"
				@respond="answerQuestions"
			/>
			<StepsDock
				v-if="todos.length > 0"
				:todos="todos"
				:is-running="isRunning"
			/>
			<QueueDock
				v-if="conversation.queued.value.length > 0"
				:queue="conversation.queued.value"
				@cancel="queueActions.cancel"
				@update="queueActions.update"
				@move="queueActions.move"
				@clear="queueActions.clear"
			/>
			<Composer
				ref="composerRef"
				:is-disabled="!isConnected || providerProblem || isUnavailable"
				:is-running="isRunning"
				:mode="mode.current.value"
				:provider="settings.provider"
				:providers="settings.providers"
				:builder-available="settings.builderAvailable"
				:is-settings-loaded="isSettingsLoaded"
				:assistant-modes="modes"
				:page="page"
				:block="mode.isBuilder.value ? mockup.focusBlock.value : null"
				:usage-label="usageLabel"
				:placeholder="placeholder"
				@submit="submit"
				@remove-block="mockup.focusBlock.value = null"
				@stop="stopTurn"
				@set-assistant="mode.setAssistant"
				@set-scope="mode.setScope"
				@set-mode="mode.setMode"
				@open-settings="navigate(SETTINGS_PAGE_PATH)"
			/>
		</div>

		<ConversationDrawer
			:open="isDrawerOpen"
			:conversations="list.conversations.value"
			:active-id="activeId"
			:shows-assistant="modes.length > 1"
			:providers="settings.providers"
			:now-ms="nowMs"
			@select="switchConversation"
			@delete="deleteConversation"
			@new="newConversation"
			@close="isDrawerOpen = false"
		/>

		<ChatToast v-if="closedNotice" icon="i-ph-chat-circle-slash">
			{{ closedNotice }}
		</ChatToast>

		<ChatToast v-if="list.pendingDelete.value" icon="i-ph-trash">
			{{
				t("dms_assistant.panel.drawer.deleted", {
					title: list.pendingDelete.value.title,
				})
			}}
			<template #action>
				<UButton
					size="xs"
					color="neutral"
					variant="outline"
					:label="t('dms_assistant.common.undo')"
					@click="list.undoRemove(list.pendingDelete.value.id)"
				/>
			</template>
		</ChatToast>

		<UndoConflictModal
			:pending="changeSetActions.pendingUndo.value"
			@confirm="changeSetActions.confirmUndo"
			@cancel="changeSetActions.cancelUndo"
		/>

		<BlockOutline :path="outlinedBlock" />
	</main>
</template>

<style scoped>
.chat-view-body {
	display: flex;
	flex: 1;
	flex-direction: column;
	min-height: 0;
	overflow-y: auto;
	scrollbar-width: thin;
	transition: opacity 150ms;
}

.chat-view-body.is-dimmed {
	opacity: 0.6;
}

.cb__dock {
	flex: none;
	border-top: var(--border-width-thin) solid var(--ui-border);
	background: var(--dms-bg-sidebar);
}
</style>

<style src="./chat-tokens.css"></style>
