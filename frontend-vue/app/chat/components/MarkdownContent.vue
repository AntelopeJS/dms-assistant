<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useCopyFeedback } from "../composables/useCopyFeedback";
import { createIncrementalMarkdown, renderMarkdown } from "../utils/markdown";
import MarkdownBlock from "./MarkdownBlock.vue";

interface Props {
	content: string;
	copyCode?: boolean;
	/** True while the answer is still arriving: the tail is re-rendered once a frame. */
	isStreaming?: boolean;
}

const props = defineProps<Props>();

const STREAMED_RENDER_DELAY_MS = 50;

const host = ref<HTMLDivElement | null>(null);
const feedback = useCopyFeedback();
const settled = shallowRef<readonly DocumentFragment[]>([]);
const open = shallowRef<DocumentFragment | null>(null);
let incremental = createIncrementalMarkdown();
let pendingFrame: ReturnType<typeof setTimeout> | null = null;

function keepCodeFocus(): void {
	const root = host.value;
	const focused = document.activeElement;
	if (!root?.contains(focused)) return;
	const buttons = () =>
		root.querySelectorAll<HTMLButtonElement>(".chat-code-actions button");
	const index = [...buttons()].findIndex((button) => button === focused);
	if (index < 0) return;
	void nextTick(() => {
		if (document.activeElement === document.body)
			buttons()[index]?.focus({ preventScroll: true });
	});
}

function renderWhole(): void {
	if (settled.value.length) keepCodeFocus();
	incremental = createIncrementalMarkdown();
	settled.value = [];
	open.value = renderMarkdown(props.content);
}

function renderStreamed(): void {
	pendingFrame = null;
	const blocks = incremental.render(props.content);
	settled.value = blocks.settled;
	open.value = blocks.open;
}

function scheduleStreamed(): void {
	if (pendingFrame !== null) return;
	pendingFrame = setTimeout(renderStreamed, STREAMED_RENDER_DELAY_MS);
}

function cancelStreamed(): void {
	if (pendingFrame !== null) clearTimeout(pendingFrame);
	pendingFrame = null;
}

watch(
	() => [props.content, props.isStreaming === true] as const,
	([, isStreaming]) => {
		if (isStreaming) {
			scheduleStreamed();
			return;
		}
		cancelStreamed();
		renderWhole();
	},
	{ immediate: true },
);

onBeforeUnmount(cancelStreamed);
</script>

<template>
	<div ref="host" class="chat-markdown">
		<MarkdownBlock
			v-for="(block, index) in settled"
			:key="index"
			class="chat-markdown-block"
			:fragment="block"
			:copy-code="copyCode ? feedback : undefined"
		/>
		<MarkdownBlock
			class="chat-markdown-block"
			:fragment="open"
			:copy-code="copyCode && !isStreaming ? feedback : undefined"
		/>
	</div>
</template>

<style scoped>
.chat-markdown {
	overflow-wrap: anywhere;
}

.chat-markdown-block {
	display: contents;
}

.chat-markdown-block:first-child > :deep(:first-child) {
	margin-top: 0;
}

.chat-markdown-block:last-child > :deep(:last-child) {
	margin-bottom: 0;
}

.chat-markdown :deep(p) {
	margin: 0 0 calc(var(--spacing) * 2);
}

.chat-markdown :deep(ul),
.chat-markdown :deep(ol) {
	margin: 0 0 calc(var(--spacing) * 2);
	padding-left: calc(var(--spacing) * 5);
}

.chat-markdown :deep(li) {
	margin: calc(var(--spacing) * 0.5) 0;
}

.chat-markdown :deep(li > ul),
.chat-markdown :deep(li > ol) {
	margin: calc(var(--spacing) * 0.5) 0;
}

.chat-markdown :deep(h1),
.chat-markdown :deep(h2),
.chat-markdown :deep(h3),
.chat-markdown :deep(h4),
.chat-markdown :deep(h5),
.chat-markdown :deep(h6) {
	margin: calc(var(--spacing) * 3) 0 calc(var(--spacing) * 1.5);
	line-height: var(--leading-tight);
	font-weight: var(--font-weight-semibold);
	color: var(--ui-text-highlighted);
}

.chat-markdown :deep(h1) {
	font-size: 1.3em;
}

.chat-markdown :deep(h2) {
	font-size: 1.2em;
}

.chat-markdown :deep(h3) {
	font-size: 1.1em;
}

.chat-markdown :deep(h4),
.chat-markdown :deep(h5),
.chat-markdown :deep(h6) {
	font-size: 1em;
}

.chat-markdown :deep(a) {
	color: var(--dms-accent);
	text-decoration: underline;
	text-underline-offset: 2px;
}

.chat-markdown :deep(code) {
	font-family: var(--font-mono);
	font-size: 0.9em;
	background: var(--ui-bg-accented);
	border: var(--border-width-thin) solid var(--ui-border);
	border-radius: var(--radius-sm);
	padding: 1px calc(var(--spacing) * 1);
}

.chat-markdown :deep(pre) {
	margin: 0 0 calc(var(--spacing) * 2);
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3);
	overflow-x: auto;
	background: var(--ui-bg-accented);
	border: var(--border-width-thin) solid var(--ui-border);
	border-radius: var(--radius-md);
}

.chat-markdown :deep(pre code) {
	background: none;
	border: 0;
	padding: 0;
}

.chat-markdown :deep(.chat-code-actions) {
	position: sticky;
	inset-inline-start: 0;
	display: flex;
	justify-content: flex-end;
	margin-bottom: var(--spacing);
	font-family: var(--font-sans);
	user-select: none;
}

.chat-markdown :deep(blockquote) {
	margin: 0 0 calc(var(--spacing) * 2);
	padding: calc(var(--spacing) * 0.5) 0 calc(var(--spacing) * 0.5)
		calc(var(--spacing) * 3);
	border-left: calc(var(--border-width-thin) * 3) solid
		var(--ui-border-accented);
	color: var(--ui-text-muted);
}

.chat-markdown :deep(table) {
	display: block;
	overflow-wrap: normal;
	overflow-x: auto;
	border-collapse: collapse;
	margin: 0 0 calc(var(--spacing) * 2);
	font-size: 0.95em;
}

.chat-markdown :deep(th),
.chat-markdown :deep(td) {
	border: var(--border-width-thin) solid var(--ui-border);
	padding: calc(var(--spacing) * 1) calc(var(--spacing) * 2);
	text-align: left;
}

.chat-markdown :deep(th) {
	background: var(--ui-bg-accented);
	font-weight: var(--font-weight-semibold);
	color: var(--ui-text-highlighted);
}

.chat-markdown :deep(hr) {
	border: 0;
	border-top: var(--border-width-thin) solid var(--ui-border);
	margin: calc(var(--spacing) * 3) 0;
}
</style>
