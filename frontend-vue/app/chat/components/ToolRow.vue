<script setup lang="ts">
import { computed, ref } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { ToolCallMessage, ToolRowState } from "../types/conversation";
import { isHiddenFromAiRefusal } from "../utils/dms-refusal";
import { formatDuration, stringifyValue } from "../utils/format";
import { describeTool, namedArguments, toolVerb } from "../utils/tool-lexicon";
import { toolDurationMs, type WaitingPosition } from "../utils/tool-state";

interface Props {
	tool: ToolCallMessage;
	state: ToolRowState;
	waiting: WaitingPosition | null;
}

interface Emits {
	focusRequest: [requestId: string];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const STATE_ICONS: Record<ToolRowState, string> = {
	done: "i-ph-check",
	running: "",
	waiting: "i-ph-hand-palm",
	denied: "i-ph-prohibit",
	blocked: "i-ph-shield-warning",
	failed: "i-ph-warning-circle",
	stopped: "i-ph-minus-circle",
	held: "i-ph-pause-circle",
};

const isOpen = ref(false);
const isRaw = ref(false);

const description = computed(() => describeTool(props.tool.item));
const verb = computed(() => toolVerb(description.value, t));
const args = computed(() => namedArguments(props.tool.args));
const rawArgs = computed(() => stringifyValue(props.tool.args));
const resultText = computed(() => stringifyValue(props.tool.result));
const isHiddenFromAi = computed(() => isHiddenFromAiRefusal(props.tool.result));

const stateLabel = computed<string>(() => {
	if (props.state === "done") {
		const duration = toolDurationMs(props.tool);
		return duration === null ? "" : formatDuration(duration);
	}
	if (props.state === "waiting" && props.waiting !== null)
		return t("dms_assistant.panel.tool.waiting_position", {
			index: props.waiting.index + 1,
			total: props.waiting.total,
		});
	return t(`dms_assistant.panel.tool.state.${props.state}`);
});

function onRowClick(): void {
	if (props.state === "waiting" && props.waiting !== null) {
		emit("focusRequest", props.waiting.requestId);
		return;
	}
	isOpen.value = !isOpen.value;
}
</script>

<template>
	<div class="cb-tool-wrap">
		<DmsRowButton
			class="cb-tool"
			:class="[`is-${state}`, { 'is-open': isOpen }]"
			:aria-expanded="state === 'waiting' ? undefined : isOpen"
			@click="onRowClick"
		>
			<UIcon :name="description.icon" class="cb-tool__icon" />
			<span class="cb-tool__label">{{ verb }}</span>
			<span class="cb-tool__target">{{ description.target }}</span>
			<span class="cb-tool__state">
				<span
					v-if="state === 'running'"
					class="spin-ai rounded-pill"
					aria-hidden="true"
				/>
				<UIcon v-else :name="STATE_ICONS[state]" class="cb-tool__state-icon" />
				{{ stateLabel }}
			</span>
		</DmsRowButton>
		<p v-if="isHiddenFromAi" class="cb-tool__hidden" role="note">
			<UIcon name="i-ph-eye-slash" class="cb-tool__hidden-icon" />
			{{ t("dms_assistant.panel.tool.hidden_from_ai") }}
		</p>
		<div v-if="isOpen" class="cb-tool__detail">
			<dl v-if="!isRaw && args.length > 0" class="cb-kv">
				<template v-for="arg in args" :key="arg.name">
					<dt>{{ arg.name }}</dt>
					<dd>{{ arg.value }}</dd>
				</template>
			</dl>
			<pre v-if="isRaw" class="cb-raw">{{ rawArgs }}</pre>
			<pre v-if="isRaw && resultText" class="cb-raw">{{ resultText }}</pre>
			<div class="cb-tool__actions">
				<UButton
					size="xs"
					color="neutral"
					variant="ghost"
					icon="i-ph-brackets-curly"
					:label="
						isRaw
							? t('dms_assistant.panel.tool.named_args')
							: t('dms_assistant.panel.tool.raw_json')
					"
					@click="isRaw = !isRaw"
				/>
			</div>
		</div>
	</div>
</template>

<style scoped>
.cb-tool {
	display: grid;
	grid-template-columns: 16px auto minmax(0, 1fr) auto;
	align-items: center;
	gap: calc(var(--spacing) * 2);
	width: 100%;
	min-height: calc(var(--spacing) * 7);
	padding: 0 calc(var(--spacing) * 2.5);
	border: 0;
	border-radius: 0;
	background: transparent;
	color: inherit;
	font: inherit;
	font-size: var(--text-xs);
	text-align: left;
	cursor: pointer;
}

.cb-tool:hover {
	background: var(--ui-bg-elevated);
}

.cb-tool:focus-visible {
	outline: 2px solid var(--dms-assistant-line);
	outline-offset: -2px;
}

.cb-tool__icon {
	width: calc(var(--spacing) * 3.75);
	height: calc(var(--spacing) * 3.75);
	color: var(--ui-text-muted);
}

.cb-tool__label {
	color: var(--ui-text-toned);
	font-weight: var(--font-weight-medium);
	white-space: nowrap;
}

.cb-tool__target {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	font: var(--font-weight-medium) var(--text-xs) var(--font-mono);
	color: var(--ui-text-muted);
}

.cb-tool__state {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.25);
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
	white-space: nowrap;
}

.cb-tool__state-icon {
	width: calc(var(--spacing) * 3.25);
	height: calc(var(--spacing) * 3.25);
}

.cb-tool.is-done .cb-tool__state-icon {
	color: var(--ui-success);
}

.cb-tool.is-running .cb-tool__state {
	color: var(--ui-assistant);
}

.cb-tool.is-waiting {
	background: var(--dms-warning-tint);
}

.cb-tool.is-waiting .cb-tool__state {
	color: var(--ui-warning);
}

.cb-tool.is-denied .cb-tool__state {
	color: var(--ui-text-toned);
}

.cb-tool.is-denied .cb-tool__state-icon,
.cb-tool.is-failed .cb-tool__state {
	color: var(--ui-error);
}

.cb-tool.is-blocked .cb-tool__state,
.cb-tool.is-held .cb-tool__state {
	color: var(--ui-warning);
}

.cb-tool.is-open {
	background: var(--ui-bg-elevated);
}

.cb-tool__hidden {
	display: flex;
	align-items: flex-start;
	gap: calc(var(--spacing) * 1.5);
	margin: calc(var(--spacing) * 0.5) calc(var(--spacing) * 2.5)
		calc(var(--spacing) * 1.5) calc(var(--spacing) * 8.5);
	font-size: var(--text-xs);
	line-height: var(--leading-normal);
	color: var(--ui-warning);
}

.cb-tool__hidden-icon {
	flex: none;
	width: calc(var(--spacing) * 3.5);
	height: calc(var(--spacing) * 3.5);
	margin-top: 1px;
}

.cb-tool__detail {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
	margin: calc(var(--spacing) * 0.5) calc(var(--spacing) * 2.5)
		calc(var(--spacing) * 2) calc(var(--spacing) * 8.5);
}

.cb-kv {
	display: grid;
	grid-template-columns: minmax(56px, max-content) minmax(0, 1fr);
	gap: calc(var(--spacing) * 0.75) calc(var(--spacing) * 2.5);
	margin: 0;
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 2.5);
	border: var(--border-width-thin) solid var(--ui-border);
	border-radius: var(--radius-md);
	background: var(--dms-bg-field);
	font: var(--font-weight-medium) var(--text-xs) / var(--leading-normal)
		var(--font-mono);
	color: var(--ui-text-toned);
}

.cb-kv dt {
	color: var(--ui-text-dimmed);
}

.cb-kv dd {
	margin: 0;
	overflow-wrap: anywhere;
}

.cb-raw {
	margin: 0;
	max-height: calc(var(--spacing) * 65);
	overflow: auto;
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 2.5);
	border: var(--border-width-thin) solid var(--ui-border);
	border-radius: var(--radius-md);
	background: var(--dms-bg-field);
	font: var(--font-weight-medium) var(--text-2xs) / var(--leading-normal)
		var(--font-mono);
	color: var(--ui-text-toned);
	white-space: pre-wrap;
	word-break: break-word;
}

.cb-tool__actions {
	display: flex;
	gap: calc(var(--spacing) * 1.5);
}
</style>
