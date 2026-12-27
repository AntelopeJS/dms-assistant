<script setup lang="ts">
import { nextTick, ref } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { QueuedMessage } from "../types/conversation";

interface Props {
	queue: QueuedMessage[];
}

interface Emits {
	cancel: [id: string];
	update: [id: string, content: string];
	move: [id: string, toIndex: number];
	clear: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const MOVE_KEYS: ReadonlyMap<string, number> = new Map([
	["ArrowUp", -1],
	["ArrowDown", 1],
]);

const editingId = ref<string | null>(null);
const draft = ref("");
const draggedId = ref<string | null>(null);
const editorEl = ref<{ textareaRef: HTMLTextAreaElement | null }[]>([]);

function startEdit(item: QueuedMessage): void {
	editingId.value = item.id;
	draft.value = item.content;
	void nextTick(() => editorEl.value[0]?.textareaRef?.focus());
}

function saveEdit(): void {
	const id = editingId.value;
	const content = draft.value.trim();
	editingId.value = null;
	if (id === null || content === "") return;
	emit("update", id, content);
}

function onEditorKeydown(event: KeyboardEvent): void {
	if (event.isComposing) return;
	if (event.key === "Escape") {
		event.stopPropagation();
		editingId.value = null;
		return;
	}
	if (event.key !== "Enter" || event.shiftKey) return;
	event.preventDefault();
	saveEdit();
}

function onHandleKeydown(
	event: KeyboardEvent,
	index: number,
	id: string,
): void {
	const step = MOVE_KEYS.get(event.key);
	if (step === undefined) return;
	event.preventDefault();
	const target = index + step;
	if (target < 0 || target >= props.queue.length) return;
	emit("move", id, target);
}

function onDrop(index: number): void {
	const id = draggedId.value;
	draggedId.value = null;
	if (id === null) return;
	emit("move", id, index);
}
</script>

<template>
	<section class="cb-queue" :aria-label="t('dms_assistant.panel.queue.aria')">
		<div class="cb-queue__head">
			<span class="cb-queue__title">
				{{ t("dms_assistant.panel.queue.title") }}
			</span>
			<UButton
				v-if="queue.length > 1"
				size="xs"
				color="neutral"
				variant="ghost"
				:label="t('dms_assistant.panel.queue.clear')"
				@click="emit('clear')"
			/>
		</div>
		<ol class="cb-queue__list">
			<li
				v-for="(item, index) in queue"
				:key="item.id"
				class="cb-queued"
				:class="{
					'is-editing': editingId === item.id,
					'is-dragged': draggedId === item.id,
				}"
				@dragover.prevent
				@drop="onDrop(index)"
			>
				<template v-if="editingId === item.id">
					<span class="cb-queued__n">{{ index + 1 }}</span>
					<span class="cb-queued__editing">
						{{ t("dms_assistant.panel.queue.editing") }}
					</span>
					<UTextarea
						ref="editorEl"
						v-model="draft"
						variant="none"
						size="xs"
						class="cb-queued__editor"
						:rows="2"
						:aria-label="t('dms_assistant.panel.queue.edit')"
						@keydown="onEditorKeydown"
					/>
					<div class="cb-queued__actions">
						<UButton
							size="xs"
							color="neutral"
							variant="ghost"
							:label="t('dms_assistant.common.cancel')"
							@click="editingId = null"
						/>
						<UButton
							size="xs"
							color="neutral"
							variant="outline"
							:label="t('dms_assistant.common.save')"
							@click="saveEdit"
						/>
					</div>
				</template>
				<template v-else>
					<UButton
						color="neutral"
						variant="ghost"
						size="xs"
						class="cb-queued__handle"
						draggable="true"
						:aria-label="t('dms_assistant.panel.queue.reorder')"
						:title="t('dms_assistant.panel.queue.reorder')"
						@dragstart="draggedId = item.id"
						@dragend="draggedId = null"
						@keydown="onHandleKeydown($event, index, item.id)"
					>
						<UIcon name="i-ph-dots-six-vertical" />
					</UButton>
					<span class="cb-queued__n">
						{{ index === 0 ? t("dms_assistant.panel.queue.next") : index + 1 }}
					</span>
					<span class="cb-queued__txt">{{ item.content }}</span>
					<span v-if="item.attachments.length > 0" class="cb-queued__files">
						<UIcon name="i-ph-paperclip" />
						{{
							t(
								"dms_assistant.panel.queue.files",
								{ count: item.attachments.length },
								item.attachments.length,
							)
						}}
					</span>
					<UButton
						size="xs"
						color="neutral"
						variant="ghost"
						square
						icon="i-ph-pencil-simple"
						:aria-label="t('dms_assistant.panel.queue.edit')"
						:title="t('dms_assistant.panel.queue.edit')"
						@click="startEdit(item)"
					/>
					<UButton
						size="xs"
						color="neutral"
						variant="ghost"
						square
						icon="i-ph-x"
						:aria-label="t('dms_assistant.panel.queue.cancel')"
						:title="t('dms_assistant.panel.queue.cancel')"
						@click="emit('cancel', item.id)"
					/>
				</template>
			</li>
		</ol>
	</section>
</template>

<style scoped>
.cb-queue {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 3.5);
	border-bottom: var(--border-width-thin) solid var(--ui-border-muted);
}

.cb-queue__head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	min-height: calc(var(--spacing) * 6);
}

.cb-queue__title {
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	letter-spacing: var(--tracking-widest);
	text-transform: uppercase;
	color: var(--ui-text-muted);
}

.cb-queue__list {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
	max-height: calc(var(--spacing) * 42);
	margin: 0;
	padding: 0;
	overflow: auto;
	list-style: none;
}

.cb-queued {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2);
	min-height: calc(var(--spacing) * 8);
	padding: calc(var(--spacing) * 1) calc(var(--spacing) * 1)
		calc(var(--spacing) * 1) calc(var(--spacing) * 1.5);
	border: var(--border-width-thin) dashed var(--ui-border-accented);
	border-radius: var(--radius-md);
	background: var(--dms-surface-card);
	font-size: var(--text-xs);
	color: var(--ui-text-toned);
}

.cb-queued.is-dragged {
	opacity: 0.5;
}

.cb-queued.is-editing {
	display: grid;
	grid-template-columns: auto 1fr;
	gap: calc(var(--spacing) * 1.5) calc(var(--spacing) * 2);
	padding: calc(var(--spacing) * 1.5) calc(var(--spacing) * 1.5)
		calc(var(--spacing) * 1.5) calc(var(--spacing) * 2.5);
	border-style: solid;
	border-color: var(--dms-assistant-line);
	color: var(--ui-assistant);
	box-shadow: var(--shadow-halo-sm);
}

:where(.cb-queued.is-editing) > * {
	color: var(--ui-text);
}

.cb-queued__handle {
	font: inherit;
	display: grid;
	place-items: center;
	width: calc(var(--spacing) * 4.5);
	height: calc(var(--spacing) * 5.5);
	padding: 0;
	border: 0;
	border-radius: var(--radius-sm);
	background: transparent;
	color: var(--ui-text-dimmed);
	cursor: grab;
}

.cb-queued__handle:focus-visible {
	outline: 2px solid var(--dms-assistant-line);
	outline-offset: 0;
}

.cb-queued__n {
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}

.cb-queued__editing {
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	letter-spacing: var(--tracking-widest);
	text-transform: uppercase;
	color: var(--ui-assistant);
}

.cb-queued__txt {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.cb-queued__files {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1);
	padding: 0 calc(var(--spacing) * 1.5);
	height: calc(var(--spacing) * 5);
	border: var(--border-width-thin) solid var(--ui-border);
	border-radius: var(--radius-sm);
	font-size: var(--text-2xs);
	color: var(--ui-text-muted);
}

.cb-queued__editor {
	grid-column: 1 / -1;
	display: flex;
	width: 100%;
}

.cb-queued__editor :deep(textarea) {
	width: 100%;
	padding: calc(var(--spacing) * 1.5) calc(var(--spacing) * 2);
	border: var(--border-width-thin) solid var(--ui-border-accented);
	border-radius: var(--radius-md);
	background: var(--dms-bg-field);
	color: var(--ui-text-highlighted);
	font: inherit;
	font-size: var(--text-xs);
	resize: vertical;
	outline: none;
}

.cb-queued__actions {
	grid-column: 1 / -1;
	display: flex;
	justify-content: flex-end;
	gap: calc(var(--spacing) * 1.5);
}
</style>
