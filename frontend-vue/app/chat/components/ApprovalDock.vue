<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import { clearOfStrip } from "../constants/strip";
import type {
	CardHandle,
	ExpiredRequest,
	PermissionAnswer,
	PermissionRequestData,
} from "../types/permission";
import type { ActiveRule } from "../types/protocol";
import {
	approvalKeyAction,
	isControlTarget,
	isTextTarget,
	isTypingKey,
	stepIndex,
	UNREAD_CARD_MS,
} from "../utils/approval-keyboard";
import { formatClock } from "../utils/format";
import { describeTool, toolVerb } from "../utils/tool-lexicon";
import PermissionCard from "./PermissionCard.vue";
import RulesList from "./RulesList.vue";

interface Props {
	requests: PermissionRequestData[];
	expired: ExpiredRequest[];
	rules: ActiveRule[];
	nowMs: number;
	timeoutMinutes: number;
	/** The history covers the dock: nobody sees what a key would answer. */
	isHistoryOpen: boolean;
}

interface Emits {
	answer: [requestId: string, answer: PermissionAnswer];
	denyAll: [];
	revokeRule: [ruleId: string];
	askAgain: [request: ExpiredRequest];
	dismissExpired: [requestId: string];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const rootEl = ref<HTMLElement | null>(null);
const focusedId = ref<string | null>(null);
const cards = new Map<string, CardHandle>();
/** The composer the dock last took the focus from. */
let emptiedComposer: HTMLTextAreaElement | null = null;
let shownAtMs = 0;

const focusedIndex = computed(() => {
	const index = props.requests.findIndex(
		(req) => req.requestId === focusedId.value,
	);
	return index === -1 ? 0 : index;
});

const focused = computed(() => props.requests[focusedIndex.value] ?? null);

const countdown = computed<string>(() => {
	const expiresAt = focused.value?.expiresAtMs;
	if (expiresAt === undefined) return "";
	return formatClock(Math.max(0, expiresAt - props.nowMs));
});

const denyAllLabel = computed(() =>
	t(
		props.requests.length === 2
			? "dms_assistant.panel.approvals.deny_both"
			: "dms_assistant.panel.approvals.deny_all",
	),
);

function expiredVerb(request: ExpiredRequest): string {
	return toolVerb(describeTool(request.item), t);
}

function isEmptyComposer(
	active: Element | null,
): active is HTMLTextAreaElement {
	return (
		active instanceof HTMLTextAreaElement &&
		active.value.trim() === "" &&
		active.closest(".composer") !== null
	);
}

/**
 * Focuses the dock, whose keys then answer the request, unless the history
 * covers it or a text field has the focus: what is typed there next would
 * answer too. Only an empty composer gives its focus up, and gets it back when
 * the person types.
 */
async function takeFocus(): Promise<void> {
	await nextTick();
	const active = document.activeElement;
	if (props.isHistoryOpen) return;
	if (isEmptyComposer(active)) emptiedComposer = active;
	else if (isTextTarget(active)) return;
	rootEl.value?.focus({ preventScroll: true });
}

function focusRequest(requestId: string): void {
	focusedId.value = requestId;
	void takeFocus();
}

/** The button clicked goes with its card: the keys must reach the next one. */
function answerRequest(requestId: string, answer: PermissionAnswer): void {
	emit("answer", requestId, answer);
	void takeFocus();
}

function move(step: number): void {
	const next = stepIndex(focusedIndex.value, step, props.requests.length);
	focusedId.value = props.requests[next]?.requestId ?? null;
}

function focusedCard(): CardHandle | undefined {
	const id = focused.value?.requestId;
	return id === undefined ? undefined : cards.get(id);
}

const KEY_ACTIONS = {
	allow: () => {
		if (performance.now() - shownAtMs >= UNREAD_CARD_MS) focusedCard()?.allow();
	},
	deny: () => focusedCard()?.deny(),
	next: () => move(1),
	previous: () => move(-1),
};

function onKeydown(event: KeyboardEvent): void {
	if (event.repeat || isControlTarget(event.target) || props.isHistoryOpen)
		return;
	const input = {
		key: event.key,
		shiftKey: event.shiftKey,
		metaKey: event.metaKey,
		ctrlKey: event.ctrlKey,
		altKey: event.altKey,
		isTextTarget: isTextTarget(event.target),
	};
	if (isTypingKey(input)) emptiedComposer?.focus();
	const action = approvalKeyAction(input);
	if (action === null) return;
	event.preventDefault();
	KEY_ACTIONS[action]();
}

function setCardHandle(requestId: string, handle: CardHandle | null): void {
	if (handle === null) cards.delete(requestId);
	else cards.set(requestId, handle);
}

watch(
	() => props.requests.map((req) => req.requestId),
	(ids, previous) => {
		if (focusedId.value === null || !ids.includes(focusedId.value))
			focusedId.value = ids[0] ?? null;
		const hasNew = ids.some((id) => !(previous ?? []).includes(id));
		if (hasNew) void takeFocus();
	},
	{ immediate: true },
);

watch(
	() => focused.value?.requestId,
	() => {
		shownAtMs = performance.now();
	},
	{ immediate: true, flush: "post" },
);

defineExpose({ focusRequest });
</script>

<template>
	<div class="cb-approve-wrap">
		<div
			v-if="requests.length > 0"
			ref="rootEl"
			class="cb-approve"
			role="alertdialog"
			tabindex="-1"
			:aria-label="t('dms_assistant.panel.approvals.aria')"
			@keydown="onKeydown"
		>
			<div class="cb-approve__head">
				<UIcon name="i-ph-hand-palm" class="cb-approve__icon" />
				<span class="cb-approve__eyebrow">
					{{
						t("dms_assistant.panel.approvals.heading", {
							index: focusedIndex + 1,
							total: requests.length,
						})
					}}
				</span>
				<span
					v-if="countdown"
					class="cb-approve__timer"
					:title="
						t('dms_assistant.panel.approvals.timer_hint', {
							minutes: timeoutMinutes,
						})
					"
				>
					<UIcon name="i-ph-timer" />
					{{
						t("dms_assistant.panel.approvals.denies_in", { time: countdown })
					}}
				</span>
			</div>
			<PermissionCard
				v-for="request in requests"
				:key="request.requestId"
				:request="request"
				:is-focused="request.requestId === focused?.requestId"
				@focus="focusRequest(request.requestId)"
				@answer="(answer) => answerRequest(request.requestId, answer)"
				@handle="(handle) => setCardHandle(request.requestId, handle)"
			/>
			<div class="cb-approve__foot">
				<UButton
					v-if="requests.length > 1"
					size="xs"
					color="neutral"
					variant="ghost"
					icon="i-ph-prohibit"
					:label="denyAllLabel"
					@click="emit('denyAll')"
				/>
				<span v-else />
				<UPopover
					v-if="rules.length > 0"
					:content="clearOfStrip({ side: 'top', align: 'end' })"
				>
					<UButton
						size="xs"
						color="neutral"
						variant="ghost"
						icon="i-ph-key"
						:label="
							t(
								'dms_assistant.panel.rules.count',
								{ count: rules.length },
								rules.length,
							)
						"
					/>
					<template #content>
						<RulesList
							:rules="rules"
							@revoke="(id) => emit('revokeRule', id)"
						/>
					</template>
				</UPopover>
			</div>
		</div>

		<div v-for="request in expired" :key="request.requestId" class="cb-expired">
			<span class="cb-expired__icon"><UIcon name="i-ph-timer" /></span>
			<div class="cb-expired__body">
				<div class="cb-expired__title">
					{{
						t("dms_assistant.panel.approvals.expired_title", {
							tool: expiredVerb(request),
						})
					}}
				</div>
				<div class="cb-expired__sub">{{ request.summary }}</div>
				<p class="cb-expired__text">
					{{
						t("dms_assistant.panel.approvals.expired_text", {
							minutes: timeoutMinutes,
						})
					}}
				</p>
				<div class="cb-expired__row">
					<UButton
						size="xs"
						color="neutral"
						variant="outline"
						icon="i-ph-arrows-clockwise"
						:label="t('dms_assistant.panel.approvals.ask_again')"
						@click="emit('askAgain', request)"
					/>
					<UButton
						size="xs"
						color="neutral"
						variant="ghost"
						:label="t('dms_assistant.common.dismiss')"
						@click="emit('dismissExpired', request.requestId)"
					/>
				</div>
			</div>
		</div>
	</div>
</template>

<style scoped>
.cb-approve-wrap:empty {
	display: none;
}

.cb-approve {
	display: grid;
	gap: calc(var(--spacing) * 2.5);
	padding: calc(var(--spacing) * 3) calc(var(--spacing) * 3.5);
	border-bottom: var(--border-width-thin) solid var(--ui-border-muted);
	background: linear-gradient(180deg, var(--dms-warning-tint), transparent 60%);
	max-height: 62vh;
	overflow: auto;
	outline: none;
}

.cb-approve:focus-visible {
	outline: 2px solid var(--dms-warning-line);
	outline-offset: -2px;
}

.cb-approve__head {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2);
}

.cb-approve__icon {
	width: calc(var(--spacing) * 3.75);
	height: calc(var(--spacing) * 3.75);
	color: var(--ui-warning);
}

.cb-approve__eyebrow {
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	letter-spacing: var(--tracking-widest);
	text-transform: uppercase;
	color: var(--ui-warning);
}

.cb-approve__timer {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.25);
	margin-left: auto;
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-muted);
}

.cb-approve__foot {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: calc(var(--spacing) * 1.5);
}

.cb-expired {
	display: flex;
	gap: calc(var(--spacing) * 2.5);
	margin: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3.5) 0;
	padding: calc(var(--spacing) * 2.75) calc(var(--spacing) * 3);
	border: var(--border-width-thin) solid var(--ui-border-accented);
	border-radius: var(--radius-lg);
	background: var(--ui-bg-elevated);
	opacity: 0.9;
}

.cb-expired__icon {
	display: grid;
	place-items: center;
	width: calc(var(--spacing) * 7);
	height: calc(var(--spacing) * 7);
	flex: none;
	border-radius: var(--radius-md);
	background: var(--ui-bg-accented);
	color: var(--ui-text-muted);
}

.cb-expired__body {
	flex: 1;
	min-width: 0;
}

.cb-expired__title {
	font-size: var(--text-md);
	font-weight: var(--font-weight-semibold);
	color: var(--ui-text-highlighted);
}

.cb-expired__sub {
	margin-top: calc(var(--spacing) * 0.5);
	font: var(--font-weight-medium) var(--text-xs) var(--font-mono);
	color: var(--ui-text-muted);
	overflow-wrap: anywhere;
}

.cb-expired__text {
	margin: calc(var(--spacing) * 1.5) 0 0;
	font-size: var(--text-xs);
	color: var(--ui-text-muted);
}

.cb-expired__row {
	display: flex;
	gap: calc(var(--spacing) * 1.5);
	margin-top: calc(var(--spacing) * 2);
}
</style>
