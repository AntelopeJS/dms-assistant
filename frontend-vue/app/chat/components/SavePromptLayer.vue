<script setup lang="ts">
import { useChatI18n } from "../composables/useChatI18n";
import type { SaveOutcome } from "../composables/useSavedPrompts";
import ChatToast from "./ChatToast.vue";
import SavePromptModal from "./SavePromptModal.vue";

/** The form saving a message as a prompt, and the notice once it is saved. */
interface Props {
	/** The message to save; the form is open while there is one. */
	text: string | null;
	/** The name of the prompt just saved, while its notice shows. */
	notice: string | null;
	save: (name: string, text: string) => Promise<SaveOutcome>;
}

interface Emits {
	close: [];
	saved: [name: string];
	open: [];
}

defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();
</script>

<template>
	<ChatToast v-if="notice" icon="i-ph-bookmark-simple">
		{{ t("dms_assistant.panel.save_prompt.saved", { name: notice }) }}
		<template #action>
			<UButton
				size="xs"
				color="neutral"
				variant="outline"
				:label="t('dms_assistant.panel.save_prompt.open_page')"
				@click="emit('open')"
			/>
		</template>
	</ChatToast>
	<SavePromptModal
		:text="text"
		:save="save"
		@close="emit('close')"
		@saved="(name) => emit('saved', name)"
	/>
</template>
