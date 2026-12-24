<script setup lang="ts">
import { computed } from "vue";
import type { PendingUndo } from "../composables/useChangeSetActions";
import { useChatI18n } from "../composables/useChatI18n";

interface Props {
	/** The undo waiting on the user; the modal is open while there is one. */
	pending: PendingUndo | null;
}

interface Emits {
	confirm: [includeLater: boolean];
	cancel: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const hasConflicts = computed(() => (props.pending?.conflicts.length ?? 0) > 0);

/** What each button drops: the files whose later lines overlap, by the text that names the button. */
const overlaps = computed(() => {
	if (props.pending === null) return [];
	const { alone, withLater } = props.pending.overlaps;
	const named = hasConflicts.value
		? [
				{ key: "overlap_only", files: alone },
				{ key: "overlap_together", files: withLater },
			]
		: [{ key: "overlap_text", files: alone }];
	return named.filter((entry) => entry.files.length > 0);
});

function onOpenChange(isOpen: boolean): void {
	if (!isOpen) emit("cancel");
}
</script>

<template>
	<UModal
		:open="pending !== null"
		:title="
			hasConflicts
				? t('dms_assistant.panel.change.conflict_title')
				: t('dms_assistant.panel.change.overlap_title')
		"
		@update:open="onOpenChange"
	>
		<template #body>
			<template v-if="hasConflicts">
				<p class="chat-view-conflict">
					{{
						t("dms_assistant.panel.change.conflict_text", {
							number: pending?.number ?? 0,
						})
					}}
				</p>
				<ul class="chat-view-conflicts">
					<li
						v-for="conflict in pending?.conflicts ?? []"
						:key="conflict.changeSetId"
					>
						<b>#{{ conflict.number }}</b>
						{{ conflict.title }}
						<span>{{ conflict.files.join(", ") }}</span>
					</li>
				</ul>
			</template>
			<div
				v-for="overlap in overlaps"
				:key="overlap.key"
				class="chat-view-overlap"
			>
				<p class="chat-view-conflict">
					{{
						t(`dms_assistant.panel.change.${overlap.key}`, {
							number: pending?.number ?? 0,
						})
					}}
				</p>
				<ul class="chat-view-conflicts">
					<li v-for="file in overlap.files" :key="file">
						<span>{{ file }}</span>
					</li>
				</ul>
			</div>
		</template>
		<template #footer>
			<div v-if="hasConflicts" class="chat-view-conflict-foot">
				<UButton
					color="neutral"
					variant="ghost"
					:label="t('dms_assistant.panel.change.undo_only')"
					@click="emit('confirm', false)"
				/>
				<UButton
					color="secondary"
					:label="t('dms_assistant.panel.change.undo_together')"
					@click="emit('confirm', true)"
				/>
			</div>
			<div v-else class="chat-view-conflict-foot">
				<UButton
					color="neutral"
					variant="ghost"
					:label="t('dms_assistant.common.cancel')"
					@click="emit('cancel')"
				/>
				<UButton
					color="warning"
					:label="t('dms_assistant.panel.change.undo_drop')"
					@click="emit('confirm', false)"
				/>
			</div>
		</template>
	</UModal>
</template>

<style scoped>
.chat-view-conflict {
	margin: 0 0 calc(var(--spacing) * 2.5);
	font-size: var(--text-md);
	line-height: var(--leading-normal);
	color: var(--ui-text-muted);
}

.chat-view-conflicts {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
	margin: 0;
	padding: 0;
	list-style: none;
	font-size: var(--text-xs);
}

.chat-view-conflicts span {
	display: block;
	font-family: var(--font-mono);
	font-size: var(--text-2xs);
	color: var(--ui-text-muted);
	overflow-wrap: anywhere;
}

.chat-view-conflicts + .chat-view-overlap,
.chat-view-overlap + .chat-view-overlap {
	margin-top: calc(var(--spacing) * 3.5);
}

.chat-view-conflict-foot {
	display: flex;
	justify-content: flex-end;
	gap: calc(var(--spacing) * 2);
	width: 100%;
}
</style>
