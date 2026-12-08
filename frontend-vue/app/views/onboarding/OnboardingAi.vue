<script setup lang="ts">
import { computed, ref } from "vue";
import { useChatI18n } from "../../chat/composables/useChatI18n";
import {
	loginOf,
	type ProviderName,
	type ProviderStatus,
} from "../../onboarding/contract";
import type { OnboardingView } from "../../onboarding/flow";
import { useOnboarding } from "../../onboarding/runtime";
import OnboardingFrame from "./OnboardingFrame.vue";
import { providerName } from "./login-text";
import ProviderMark from "./ProviderMark.vue";

/** Which AI the assistant runs on: a login that works is used as it is, any other is set up next. */
const props = defineProps<{
	view: Extract<OnboardingView, { kind: "ai" }>;
}>();

const onboarding = useOnboarding();
const { t } = useChatI18n();
const busy = ref(false);

/** What the hint says of a login found for Claude or Codex, which word their own sign-in. */
const NATIVE_HINTS = {
	claude: {
		expired: "dms_assistant.views.onboarding.ai.expired_claude",
		found: "dms_assistant.views.onboarding.ai.found_claude",
		foundPlain: "dms_assistant.views.onboarding.ai.found_claude_plain",
	},
	codex: {
		expired: "dms_assistant.views.onboarding.ai.expired_codex",
		found: "dms_assistant.views.onboarding.ai.found_codex",
		foundPlain: "dms_assistant.views.onboarding.ai.found_codex_plain",
	},
};

const providers = computed(() => onboarding.state.value?.providers ?? []);

function statusOf(provider: ProviderName) {
	const state = onboarding.state.value;
	return state ? loginOf(state, provider).status : "signed-out";
}

/** What each card says its subscription is; one text serves every ACP agent. */
function textOf(provider: ProviderName): string {
	switch (provider) {
		case "claude":
			return "dms_assistant.views.onboarding.ai.claude_text";
		case "codex":
			return "dms_assistant.views.onboarding.ai.codex_text";
		default:
			return "dms_assistant.views.onboarding.ai.acp_text";
	}
}

/** The agent's CLI is not on this machine: its card says so before anything is picked. */
function isMissing(status: ProviderStatus): boolean {
	return status.code === "acp_cli_missing";
}

const chosen = computed(() => {
	const state = onboarding.state.value;
	return state === null || props.view.choice === null
		? undefined
		: loginOf(state, props.view.choice);
});
const works = computed(() => chosen.value?.status === "signed-in");

const hint = computed(() => {
	const login = chosen.value;
	const choice = props.view.choice;
	if (choice === null || login === undefined) return null;
	const native =
		choice === "claude" || choice === "codex" ? NATIVE_HINTS[choice] : null;
	if (login.status === "expired" && native !== null) {
		return { tone: "text-warning", text: t(native.expired) };
	}
	if (login.status !== "signed-in") return null;
	const { email } = login;
	if (native === null) {
		return {
			tone: "text-success",
			text: t("dms_assistant.views.onboarding.ai.found_acp", {
				agent: providerName(choice, providers.value),
			}),
		};
	}
	const text =
		email === undefined ? t(native.foundPlain) : t(native.found, { email });
	return { tone: "text-success", text };
});

async function proceed(): Promise<void> {
	const provider = props.view.choice;
	if (provider === null) return;
	if (!works.value) {
		onboarding.send({ type: "sign-in", provider });
		return;
	}
	busy.value = true;
	await onboarding.useLogin(provider, "signed-in");
	busy.value = false;
}
</script>

<template>
	<OnboardingFrame
		:title="t('dms_assistant.views.onboarding.ai.title')"
		:lede="t('dms_assistant.views.onboarding.ai.lede')"
	>
		<div class="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup">
			<DmsRadioRow
				v-for="entry in providers"
				:key="entry.name"
				:model-value="view.choice ?? undefined"
				:value="entry.name"
				name="onboarding-ai-provider"
				:data-provider="entry.name"
				@update:model-value="
					onboarding.send({ type: 'choose', provider: entry.name })
				"
			>
				<template #leading>
					<ProviderMark :provider="entry.name" />
				</template>
				<template #label>
					<span class="flex items-center gap-2">
						{{ providerName(entry.name, providers) }}
						<UBadge
							v-if="statusOf(entry.name) === 'signed-in'"
							color="success"
							variant="soft"
							size="sm"
							:label="t('dms_assistant.views.onboarding.ai.signed_in')"
						/>
						<UBadge
							v-else-if="statusOf(entry.name) === 'expired'"
							color="warning"
							variant="soft"
							size="sm"
							:label="t('dms_assistant.views.onboarding.ai.expired')"
						/>
						<UBadge
							v-else-if="isMissing(entry)"
							color="neutral"
							variant="soft"
							size="sm"
							:label="t('dms_assistant.views.onboarding.ai.not_installed')"
						/>
					</span>
				</template>
				<template #description>
					{{ t(textOf(entry.name)) }}
				</template>
			</DmsRadioRow>
		</div>
		<p
			v-if="hint"
			class="text-md/5 mt-3 flex items-start gap-1.5"
			:class="hint.tone"
		>
			<UIcon name="i-ph-info" class="mt-0.5 size-4 shrink-0" />
			{{ hint.text }}
		</p>
		<template #footer>
			<UButton
				v-if="onboarding.flow.value.history.length > 0"
				:label="t('dms_assistant.views.onboarding.back')"
				icon="i-ph-arrow-left"
				color="neutral"
				variant="ghost"
				@click="onboarding.send({ type: 'back' })"
			/>
			<span class="flex-1" />
			<UButton
				:label="
					works
						? t('dms_assistant.views.onboarding.ai.use')
						: t('dms_assistant.views.onboarding.proceed')
				"
				trailing-icon="i-ph-arrow-right"
				:disabled="view.choice === null"
				:loading="busy"
				@click="proceed"
			/>
		</template>
	</OnboardingFrame>
</template>
