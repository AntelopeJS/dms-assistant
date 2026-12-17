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
	/** What the owner runs in a terminal to sign in to an ACP agent. */
	signInCommand?: string;
	/** The npm package an ACP agent's missing CLI comes from. */
	npmPackage?: string;
}

const REASON_KEYS: Record<ProviderUnavailableCode, string> = {
	codex_not_signed_in: "dms_assistant.panel.errors.codex_not_signed_in",
	acp_not_signed_in: "dms_assistant.panel.errors.acp_not_signed_in",
	acp_cli_missing: "dms_assistant.panel.errors.acp_cli_missing",
};

interface Emits {
	openSettings: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();
const reasonText = computed(() => {
	const { code, agentName, signInCommand = "", npmPackage = "" } = props;
	if (code === undefined) return props.reason;
	return t(REASON_KEYS[code], {
		agent: agentName,
		command: signInCommand,
		package: npmPackage,
	});
});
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
	border: var(--border-width-thin) solid var(--dms-error-line);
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
