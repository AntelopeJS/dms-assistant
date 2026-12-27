<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { QuestionReply, QuestionRequestData } from "../types/question";
import { isTextTarget } from "../utils/approval-keyboard";
import { formatClock } from "../utils/format";

interface Props {
	request: QuestionRequestData;
	nowMs: number;
}

interface Emits {
	respond: [requestId: string, replies: QuestionReply[]];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const OTHER = -1;
const NONE = -2;
const ENTER_KEY = "Enter";

const page = ref(0);
const choices = ref<number[]>([]);
const customTexts = ref<string[]>([]);
const skipped = ref<boolean[]>([]);
const rootEl = ref<HTMLElement | null>(null);
const customEl = ref<{ textareaRef: HTMLTextAreaElement | null } | null>(null);

const questions = computed(() => props.request.questions);
const total = computed(() => questions.value.length);
const current = computed(() => questions.value[page.value]);
const choice = computed(() => choices.value[page.value] ?? NONE);
const radioName = computed(
	() => `question-${props.request.requestId}-${page.value}`,
);
const isLast = computed(() => page.value >= total.value - 1);

const countdown = computed<string>(() => {
	return formatClock(Math.max(0, props.request.expiresAtMs - props.nowMs));
});

const canAdvance = computed<boolean>(() => {
	if (choice.value === OTHER)
		return (customTexts.value[page.value] ?? "").trim() !== "";
	return choice.value !== NONE;
});

function reset(): void {
	page.value = 0;
	choices.value = questions.value.map(() => 0);
	customTexts.value = questions.value.map(() => "");
	skipped.value = questions.value.map(() => false);
	void nextTick(() => {
		if (!isTypingElsewhere()) rootEl.value?.focus({ preventScroll: true });
	});
}

function isTypingElsewhere(): boolean {
	const active = document.activeElement;
	return (
		(active instanceof HTMLTextAreaElement ||
			active instanceof HTMLInputElement) &&
		active.value.trim() !== "" &&
		rootEl.value?.contains(active) !== true
	);
}

watch(() => props.request.requestId, reset, { immediate: true });

function setAt<T>(list: T[], index: number, value: T): T[] {
	const next = [...list];
	next[index] = value;
	return next;
}

function pick(index: number): void {
	choices.value = setAt(choices.value, page.value, index);
	skipped.value = setAt(skipped.value, page.value, false);
	if (index === OTHER)
		void nextTick(() => customEl.value?.textareaRef?.focus());
}

function replyAt(index: number): QuestionReply {
	const picked = choices.value[index] ?? NONE;
	if (skipped.value[index] === true || picked === NONE)
		return { answer: "", isCustom: false, skipped: true };
	if (picked === OTHER)
		return {
			answer: (customTexts.value[index] ?? "").trim(),
			isCustom: true,
			skipped: false,
		};
	return {
		answer: questions.value[index]?.options[picked]?.label ?? "",
		isCustom: false,
		skipped: false,
	};
}

function isEmptyOther(index: number): boolean {
	return (
		skipped.value[index] !== true &&
		choices.value[index] === OTHER &&
		(customTexts.value[index] ?? "").trim() === ""
	);
}

function finishOrNext(): void {
	if (!isLast.value) {
		page.value += 1;
		return;
	}
	const unanswered = questions.value.findIndex((_, index) =>
		isEmptyOther(index),
	);
	if (unanswered !== -1) {
		page.value = unanswered;
		return;
	}
	emit(
		"respond",
		props.request.requestId,
		questions.value.map((_, index) => replyAt(index)),
	);
}

function next(): void {
	if (!canAdvance.value) return;
	skipped.value = setAt(skipped.value, page.value, false);
	finishOrNext();
}

function skip(): void {
	skipped.value = setAt(skipped.value, page.value, true);
	finishOrNext();
}

function onKeydown(event: KeyboardEvent): void {
	if (event.isComposing) return;
	if (isTextTarget(event.target)) {
		if (event.key === ENTER_KEY && !event.shiftKey) {
			event.preventDefault();
			next();
		}
		return;
	}
	if (event.metaKey || event.ctrlKey || event.altKey) return;
	if (event.key === ENTER_KEY) {
		if (
			event.target instanceof Element &&
			event.target.closest("button") !== null
		)
			return;
		event.preventDefault();
		next();
		return;
	}
	const index = Number.parseInt(event.key, 10) - 1;
	const optionCount = current.value?.options.length ?? 0;
	if (Number.isNaN(index) || index < 0 || index > optionCount) return;
	event.preventDefault();
	pick(index === optionCount ? OTHER : index);
}
</script>

<template>
	<div
		v-if="current"
		ref="rootEl"
		class="cb-ask"
		role="dialog"
		tabindex="-1"
		:aria-label="t('dms_assistant.panel.questions.aria')"
		@keydown="onKeydown"
	>
		<div class="cb-ask__top">
			<span class="cb-ask__eyebrow">
				✦
				{{
					t("dms_assistant.panel.questions.heading", {
						index: page + 1,
						total,
						header: current.header,
					})
				}}
			</span>
			<span v-if="countdown" class="cb-ask__timer">
				<UIcon name="i-ph-timer" />
				{{ countdown }}
			</span>
			<div v-if="total > 1" class="cb-ask__pages" role="tablist">
				<UButton
					v-for="(_, index) in questions"
					:key="index"
					color="neutral"
					variant="ghost"
					size="xs"
					role="tab"
					class="cb-ask__page"
					:class="{ 'is-active': index === page }"
					:aria-selected="index === page"
					@click="page = index"
				>
					{{ index + 1 }}
				</UButton>
			</div>
		</div>
		<div class="cb-ask__q">{{ current.question }}</div>
		<div class="cb-ask__opts" role="radiogroup">
			<DmsRadioRow
				v-for="(option, index) in current.options"
				:key="option.label"
				:model-value="choice"
				:value="index"
				:name="radioName"
				class="opt-card"
				:class="{ 'is-selected': choice === index }"
				@update:model-value="pick(index)"
			>
				<template #leading>
					<span class="opt-card__k">{{ index + 1 }}</span>
				</template>
				<template #label>
					<span class="opt-card__label">
						{{ option.label }}
						<UBadge
							v-if="index === 0"
							size="sm"
							color="secondary"
							variant="subtle"
							:label="t('dms_assistant.panel.questions.suggested')"
						/>
					</span>
				</template>
				<template v-if="option.description" #description>
					{{ option.description }}
				</template>
			</DmsRadioRow>
			<DmsRadioRow
				:model-value="choice"
				:value="OTHER"
				:name="radioName"
				class="opt-card"
				:class="{ 'is-selected': choice === OTHER }"
				@update:model-value="pick(OTHER)"
			>
				<template #leading>
					<span class="opt-card__k">{{ current.options.length + 1 }}</span>
				</template>
				<template #label>
					{{ t("dms_assistant.panel.questions.other") }}
				</template>
				<template #description>
					{{ t("dms_assistant.panel.questions.other_hint") }}
				</template>
			</DmsRadioRow>
			<UTextarea
				v-if="choice === OTHER"
				ref="customEl"
				v-model="customTexts[page]"
				variant="none"
				size="xs"
				class="cb-ask__custom"
				:rows="2"
				:placeholder="t('dms_assistant.panel.questions.other_placeholder')"
			/>
		</div>
		<div class="cb-ask__foot">
			<UButton
				size="sm"
				color="neutral"
				variant="ghost"
				:label="t('dms_assistant.panel.questions.skip')"
				@click="skip"
			/>
			<span class="cb-ask__spacer" />
			<span class="cb-ask__count">
				{{
					t("dms_assistant.panel.questions.answer_count", {
						index: page + 1,
						total,
					})
				}}
			</span>
			<UButton
				size="sm"
				color="secondary"
				:disabled="!canAdvance"
				@click="next"
			>
				{{
					t(
						isLast
							? "dms_assistant.panel.questions.send"
							: "dms_assistant.panel.questions.next",
					)
				}}
				<UKbd value="↵" size="sm" />
			</UButton>
		</div>
	</div>
</template>

<style scoped>
.cb-ask {
	display: grid;
	gap: calc(var(--spacing) * 2.5);
	padding: calc(var(--spacing) * 3) calc(var(--spacing) * 3.5);
	border-bottom: var(--border-width-thin) solid var(--ui-border-muted);
	background: linear-gradient(
		180deg,
		var(--dms-assistant-tint),
		transparent 60%
	);
	outline: none;
}

.cb-ask:focus-visible {
	outline: 2px solid var(--dms-assistant-line);
	outline-offset: -2px;
}

.cb-ask__top {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2);
}

.cb-ask__eyebrow {
	flex: 1;
	min-width: 0;
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	letter-spacing: var(--tracking-widest);
	text-transform: uppercase;
	color: var(--ui-assistant);
}

.cb-ask__timer {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1);
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-muted);
}

.cb-ask__pages {
	display: inline-flex;
	padding: calc(var(--spacing) * 0.5);
	border-radius: var(--radius-md);
	background: var(--ui-bg-accented);
}

.cb-ask__page {
	padding: 0 calc(var(--spacing) * 1.5);
	min-width: calc(var(--spacing) * 5.5);
	height: calc(var(--spacing) * 5);
	border: 0;
	border-radius: var(--radius-sm);
	background: transparent;
	color: var(--ui-text-muted);
	font: var(--font-weight-semibold) var(--text-2xs) var(--font-mono);
	cursor: pointer;
}

.cb-ask__page.is-active {
	background: var(--dms-surface-card);
	color: var(--ui-text-highlighted);
	outline: 1px solid var(--ui-border);
}

.cb-ask__page:focus-visible,
.cb-ask__page.is-active:focus-visible {
	outline: 2px solid var(--dms-assistant-line);
	outline-offset: 1px;
}

.cb-ask__q {
	font-size: var(--text-sm);
	font-weight: var(--font-weight-semibold);
	line-height: var(--leading-snug);
	color: var(--ui-text-highlighted);
}

.cb-ask__opts {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
}

.opt-card__k {
	display: grid;
	place-items: center;
	width: calc(var(--spacing) * 4.5);
	height: calc(var(--spacing) * 4.5);
	margin-top: 1px;
	border: var(--border-width-thin) solid var(--ui-border-accented);
	border-radius: var(--radius-sm);
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	color: var(--ui-text-muted);
}

.opt-card.is-selected .opt-card__k {
	border-color: var(--ui-assistant);
	background: var(--ui-assistant);
	color: var(--ui-bg);
}
.opt-card__label {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
}

.cb-ask__custom {
	display: flex;
	width: 100%;
}

.cb-ask__custom :deep(textarea) {
	width: 100%;
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 2.5);
	border: var(--border-width-thin) solid var(--dms-assistant-line);
	border-radius: var(--radius-md);
	background: var(--dms-bg-field);
	color: var(--ui-text-highlighted);
	font: inherit;
	font-size: var(--text-xs);
	resize: vertical;
	outline: none;
}

.cb-ask__foot {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
}

.cb-ask__spacer {
	flex: 1;
}

.cb-ask__count {
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}
</style>
