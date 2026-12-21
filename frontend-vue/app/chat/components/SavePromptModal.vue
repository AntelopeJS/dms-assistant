<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { SaveOutcome, SaveRefusal } from "../composables/useSavedPrompts";

interface Props {
	/** The message to save; the form is open while there is one. */
	text: string | null;
	save: (name: string, text: string) => Promise<SaveOutcome>;
}

interface Emits {
	close: [];
	saved: [name: string];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const NAME_MAX_CHARS = 80;
const NAME_WORDS = 6;
const WHITESPACE = /\s+/;

const name = ref("");
const body = ref("");
const isSaving = ref(false);
const refusal = ref<SaveRefusal | null>(null);

/** The first words of the message, as the name it starts with. */
function suggestedName(text: string): string {
	return text
		.trim()
		.split(WHITESPACE)
		.slice(0, NAME_WORDS)
		.join(" ")
		.slice(0, NAME_MAX_CHARS)
		.trim();
}

watch(
	() => props.text,
	(text) => {
		if (text === null) return;
		name.value = suggestedName(text);
		body.value = text;
		refusal.value = null;
	},
	{ immediate: true },
);

const canSave = computed(
	() =>
		!isSaving.value &&
		name.value.trim().length > 0 &&
		body.value.trim().length > 0,
);

const errorText = computed(() => {
	const current = refusal.value;
	if (current === null) return "";
	return current.messageKey === undefined
		? t("dms_assistant.panel.save_prompt.failed")
		: t(current.messageKey, current.params);
});

function onOpenChange(isOpen: boolean): void {
	if (!isOpen) emit("close");
}

async function submit(): Promise<void> {
	if (!canSave.value) return;
	isSaving.value = true;
	refusal.value = null;
	const outcome = await props.save(name.value.trim(), body.value);
	isSaving.value = false;
	if (outcome.ok) {
		emit("saved", outcome.prompt.name);
		return;
	}
	refusal.value = outcome.refusal;
}
</script>

<template>
	<UModal
		:open="text !== null"
		:title="t('dms_assistant.panel.save_prompt.title')"
		@update:open="onOpenChange"
	>
		<template #body>
			<form class="save-prompt" @submit.prevent="submit">
				<UFormField :label="t('dms_assistant.panel.save_prompt.name')">
					<UInput
						v-model="name"
						class="save-prompt__name"
						:maxlength="NAME_MAX_CHARS"
						:aria-invalid="refusal?.field === 'name'"
					/>
				</UFormField>
				<UFormField :label="t('dms_assistant.panel.save_prompt.text')">
					<UTextarea v-model="body" :rows="6" autoresize />
				</UFormField>
				<p class="save-prompt__hint">
					{{ t("dms_assistant.panel.save_prompt.hint") }}
				</p>
				<p v-if="errorText" class="save-prompt__error" role="alert">
					{{ errorText }}
				</p>
			</form>
		</template>
		<template #footer>
			<div class="save-prompt__foot">
				<UButton
					color="neutral"
					variant="ghost"
					:label="t('dms_assistant.common.cancel')"
					@click="emit('close')"
				/>
				<UButton
					color="secondary"
					icon="i-ph-bookmark-simple"
					:loading="isSaving"
					:disabled="!canSave"
					:label="t('dms_assistant.panel.save_prompt.save')"
					@click="submit"
				/>
			</div>
		</template>
	</UModal>
</template>

<style scoped>
.save-prompt {
	display: grid;
	gap: calc(var(--spacing) * 3);
}

.save-prompt__hint {
	margin: 0;
	font-size: var(--text-xs);
	color: var(--ui-text-muted);
}

.save-prompt__error {
	margin: 0;
	font-size: var(--text-xs);
	color: var(--ui-error);
}

.save-prompt__foot {
	display: flex;
	justify-content: flex-end;
	gap: calc(var(--spacing) * 2);
	width: 100%;
}
</style>
