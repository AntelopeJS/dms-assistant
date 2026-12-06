<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { ProviderUnavailableCode } from "../types/settings";

interface Props {
	agentName: string;
	/** Why the provider cannot run, as the sidecar reported it, in English. */
	reason: string;
	/** Set when the panel words the reason itself. */
	code?: ProviderUnavailableCode;
}

const REASON_KEYS: Record<ProviderUnavailableCode, string> = {
	codex_not_signed_in: "dms_assistant.panel.errors.codex_not_signed_in",
};

interface Emits {
	openSettings: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();
const reasonText = computed(() =>
	props.code === undefined ? props.reason : t(REASON_KEYS[props.code]),
);
</script>

<template>
	<div class="chat-view-provider">
		<div class="cb-provider" role="alert">
			<UIcon name="i-ph-key" class="cb-provider__icon" />
			<div>
				<b>
					{{
						t("dms_assistant.panel.errors.agent_cant_run", { agent: agentName })
					}}
				</b>
				{{ reasonText }}
				{{ t("dms_assistant.panel.errors.agent_no_fallback") }}
				<div class="cb-provider__row">
					<UButton
						size="xs"
						color="neutral"
						variant="outline"
						icon="i-ph-gear-six"
						:label="t('dms_assistant.panel.errors.open_settings')"
						@click="emit('openSettings')"
					/>
				</div>
			</div>
		</div>
	</div>
</template>

<style scoped>
.chat-view-provider {
	padding: 0 calc(var(--spacing) * 3.5) calc(var(--spacing) * 4);
}

.cb-provider {
	display: flex;
	gap: calc(var(--spacing) * 2.5);
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3);
	border: 1px solid var(--dms-error-line);
	border-radius: var(--radius-lg);
	background: var(--dms-error-tint);
	font-size: var(--text-xs);
	line-height: var(--leading-normal);
	color: var(--ui-text-toned);
}

.cb-provider__icon {
	width: calc(var(--spacing) * 4);
	height: calc(var(--spacing) * 4);
	flex: none;
	margin-top: 1px;
	color: var(--ui-error);
}

.cb-provider b {
	font-weight: var(--font-weight-semibold);
	color: var(--ui-text-highlighted);
}

.cb-provider__row {
	margin-top: calc(var(--spacing) * 2);
}
</style>
