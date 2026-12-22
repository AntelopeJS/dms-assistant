<script setup lang="ts">
import { computed, inject, onMounted, ref, watch } from "vue";
import { useDmsRoute, useDmsRouter } from "#dms/frontend-module";
import { ASSISTANT_SESSION_KEY } from "../runtime/assistant-session";
import {
	launchPrompt,
	launchRequestOf,
	type PromptLaunchRequest,
	queryWithoutLaunch,
} from "../views/utils/prompt-launch";

type Problem = "not_found" | "failed";

const PROBLEM_KEYS: Record<Problem, string> = {
	not_found: "dms_assistant.views.prompts.launcher.not_found",
	failed: "dms_assistant.views.prompts.launcher.failed",
};

/**
 * The Prompts page's hand-over to the chat panel. Run, Use as draft, a row's
 * last run and a notification's link lead to this page with a query
 * (`?run=`, `?draft=`, `?conversation=`): once the tab's assistant runs, the
 * request goes to the panel and leaves the URL. It shows nothing else, but
 * says so when the prompt is gone or could not be read.
 */
const { t } = useI18n();
const route = useDmsRoute();
const router = useDmsRouter();
const sessionRef = inject(ASSISTANT_SESSION_KEY, null);
const session = computed(() => sessionRef?.value ?? null);
const isMounted = ref(false);
const problem = ref<Problem | null>(null);
const pending = ref<PromptLaunchRequest | null>(null);

const request = computed(() => launchRequestOf(route.query));
const retryActions = computed(() =>
	problem.value === "failed"
		? [
				{
					label: t("dms_assistant.views.prompts.launcher.retry"),
					color: "neutral" as const,
					variant: "outline" as const,
					onClick: () => void launch(),
				},
			]
		: [],
);

async function launch(): Promise<void> {
	const current = request.value;
	const assistant = session.value;
	if (!isMounted.value || current === null || assistant === null) return;
	if (pending.value !== null) return;
	pending.value = current;
	problem.value = null;
	try {
		const outcome = await launchPrompt(current, assistant);
		if (outcome === "not_found") problem.value = "not_found";
		await router.replace({
			path: route.path,
			query: queryWithoutLaunch(route.query),
		});
	} catch {
		problem.value = "failed";
	} finally {
		pending.value = null;
	}
}

watch([request, session, isMounted], () => void launch());

onMounted(() => {
	isMounted.value = true;
});
</script>

<template>
	<Transition name="prompt-launcher">
		<UAlert
			v-if="problem"
			class="prompt-launcher"
			color="warning"
			variant="subtle"
			icon="i-ph-warning-circle"
			:title="t(PROBLEM_KEYS[problem])"
			:actions="retryActions"
			:close="true"
			@update:open="problem = null"
		/>
	</Transition>
</template>

<style scoped>
.prompt-launcher {
	margin-bottom: calc(var(--spacing) * 3);
}

.prompt-launcher-enter-active,
.prompt-launcher-leave-active {
	transition: opacity 200ms;
}

.prompt-launcher-enter-from,
.prompt-launcher-leave-to {
	opacity: 0;
}
</style>
