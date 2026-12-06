<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import { FEEDBACK_MAX_CHARS } from "../constants/protocol";
import type {
	CardHandle,
	PermissionAnswer,
	PermissionRequestData,
} from "../types/permission";
import type { PermissionRule } from "../types/protocol";
import {
	actionPreviewRows,
	dmsLabel,
	isDestructiveAction,
	matchesConfirmText,
} from "../utils/action-preview";
import {
	heldPreviewRows,
	isStackedRow,
	permissionCardText,
	permissionIcon,
	ruleLabelKey,
} from "../utils/permission-view";
import { type NamedArgument, namedArguments } from "../utils/tool-lexicon";
import DiffView from "./DiffView.vue";

interface Props {
	request: PermissionRequestData;
	isFocused: boolean;
}

interface Emits {
	answer: [answer: PermissionAnswer];
	focus: [];
	/** The card's handle once it is shown, `null` once it is gone. */
	handle: [handle: CardHandle | null];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t, locale } = useChatI18n();

const ONCE_SCOPE = "once";

const scope = ref<string>(ONCE_SCOPE);
const isSuggesting = ref(false);
const feedback = ref("");
const typedName = ref("");

const text = computed(() => permissionCardText(props.request, t));
const icon = computed(() => permissionIcon(props.request));
const preview = computed(() => props.request.preview);
const isDestructive = computed(
	() =>
		preview.value.type === "destructive" ||
		(preview.value.type === "action" && isDestructiveAction(preview.value)),
);
const actionDialog = computed(() =>
	preview.value.type === "action" ? preview.value.dialog : undefined,
);
function namedRows(): NamedArgument[] {
	if (preview.value.type === "action")
		return actionPreviewRows(preview.value, t, locale.value);
	if (preview.value.type === "held")
		return heldPreviewRows(preview.value.details);
	if (preview.value.type === "generic" || preview.value.type === "held_tool")
		return namedArguments(preview.value.args);
	return isDestructive.value ? namedArguments(props.request.args) : [];
}

const argumentRows = computed(() =>
	namedRows().map((row) => ({ ...row, isStacked: isStackedRow(row) })),
);

const scopes = computed(() =>
	props.request.ruleOptions.map((rule, index) => ({
		id: String(index),
		rule,
		label: t(ruleLabelKey(rule), { value: rule.value }),
	})),
);

const confirmText = computed<string>(() => {
	if (preview.value.type === "destructive")
		return preview.value.confirmText ?? "";
	if (preview.value.type === "action")
		return preview.value.dialog?.confirmText ?? "";
	return "";
});

const canAllow = computed<boolean>(() => {
	if (preview.value.type === "action")
		return matchesConfirmText(preview.value, typedName.value);
	return (
		confirmText.value === "" || typedName.value.trim() === confirmText.value
	);
});

function chosenRule(): PermissionRule | undefined {
	return scopes.value.find((option) => option.id === scope.value)?.rule;
}

function allow(): void {
	if (!canAllow.value) return;
	if (preview.value.type === "action") {
		emit(
			"answer",
			confirmText.value === ""
				? { decision: "allow_once" }
				: { decision: "allow_once", confirmText: typedName.value.trim() },
		);
		return;
	}
	const rule = chosenRule();
	emit(
		"answer",
		rule === undefined
			? { decision: "allow_once" }
			: { decision: "allow_rule", rule },
	);
}

function deny(): void {
	emit("answer", { decision: "deny" });
}

function sendSuggestion(): void {
	const value = feedback.value.trim();
	if (value === "") return;
	emit("answer", { decision: "deny", feedback: value });
}

onMounted(() => emit("handle", { allow, deny }));
onBeforeUnmount(() => emit("handle", null));
</script>

<template>
	<div
		class="perm"
		:class="{ 'is-focused': isFocused, 'is-danger': isDestructive }"
		:data-request-id="request.requestId"
	>
		<div class="perm__head">
			<span class="perm__icon" :data-kind="request.kind">
				<UIcon :name="icon" />
			</span>
			<div class="perm__titles">
				<div class="perm__title">{{ text.title }}</div>
				<div v-if="text.sub || preview.type === 'diff'" class="perm__sub">
					{{ text.sub }}
					<template v-if="preview.type === 'diff'">
						·
						<span class="plus">+{{ preview.added }}</span>
						<span class="minus">−{{ preview.removed }}</span>
					</template>
				</div>
			</div>
			<UBadge
				v-if="
					preview.type === 'destructive' &&
					preview.consequence === 'deletes_data'
				"
				size="sm"
				color="error"
				variant="subtle"
				:label="t('dms_assistant.panel.approvals.data_loss')"
			/>
			<UButton
				v-if="!isFocused"
				size="xs"
				color="neutral"
				variant="outline"
				@click="emit('focus')"
			>
				{{ t("dms_assistant.panel.approvals.review") }}
				<UKbd value="J" size="sm" />
			</UButton>
		</div>

		<template v-if="isFocused">
			<p v-if="text.why" class="perm__why">{{ text.why }}</p>
			<div
				v-if="actionDialog?.title || actionDialog?.description"
				class="perm__dialog"
			>
				<strong v-if="actionDialog.title">
					{{ dmsLabel(actionDialog.title, t) }}
				</strong>
				<p v-if="actionDialog.description">
					{{ dmsLabel(actionDialog.description, t) }}
				</p>
			</div>
			<div class="perm__body">
				<DiffView v-if="preview.type === 'diff'" :hunks="preview.hunks" />
				<div v-else-if="preview.type === 'command'" class="perm__cmd">
					<span class="perm__prompt">$</span>
					<span>{{ preview.command }}</span>
				</div>
				<div v-else-if="preview.type === 'web'" class="perm__cmd">
					<UIcon name="i-ph-globe" />
					<span>{{ preview.url }}</span>
				</div>
				<dl
					v-else-if="argumentRows.length > 0"
					class="perm__kv"
					:class="{
						'is-full': preview.type === 'held' || preview.type === 'action',
					}"
				>
					<template v-for="arg in argumentRows" :key="arg.name">
						<dt :class="{ 'is-stacked': arg.isStacked }">{{ arg.name }}</dt>
						<dd :class="{ 'is-stacked': arg.isStacked }">{{ arg.value }}</dd>
					</template>
				</dl>
				<label v-if="confirmText" class="perm__confirm">
					<span>
						{{ t("dms_assistant.panel.approvals.type_to_confirm_before") }}
						<code class="inline-code">{{ confirmText }}</code>
						{{ t("dms_assistant.panel.approvals.type_to_confirm_after") }}
					</span>
					<UInput
						v-model="typedName"
						size="sm"
						class="perm__confirm-input"
						:placeholder="confirmText"
						autocomplete="off"
						spellcheck="false"
					/>
				</label>
			</div>

			<div
				v-if="!request.alwaysAsk && scopes.length > 0"
				class="perm__scope"
				role="radiogroup"
				:aria-label="t('dms_assistant.panel.approvals.scope_label')"
			>
				<label class="scope-opt">
					<input v-model="scope" type="radio" :value="ONCE_SCOPE" />
					{{ text.onceLabel }}
				</label>
				<label v-for="option in scopes" :key="option.id" class="scope-opt">
					<input v-model="scope" type="radio" :value="option.id" />
					<span class="scope-opt__label">{{ option.label }}</span>
					<small>{{ t("dms_assistant.panel.approvals.this_chat") }}</small>
				</label>
			</div>
			<div v-if="isSuggesting" class="perm__suggest">
				<UTextarea
					v-model="feedback"
					:rows="2"
					autoresize
					:maxlength="FEEDBACK_MAX_CHARS"
					:placeholder="t('dms_assistant.panel.approvals.suggest_placeholder')"
					class="w-full"
				/>
				<div class="perm__suggest-row">
					<UButton
						size="xs"
						color="neutral"
						variant="ghost"
						:label="t('dms_assistant.common.cancel')"
						@click="isSuggesting = false"
					/>
					<UButton
						size="xs"
						color="neutral"
						variant="outline"
						:disabled="feedback.trim() === ''"
						:label="t('dms_assistant.panel.approvals.send_suggestion')"
						@click="sendSuggestion"
					/>
				</div>
			</div>

			<div class="perm__foot">
				<UButton
					v-if="!isSuggesting && !isDestructive && preview.type !== 'action'"
					size="sm"
					color="neutral"
					variant="ghost"
					icon="i-ph-chat-circle-dots"
					:label="t('dms_assistant.panel.approvals.suggest')"
					@click="isSuggesting = true"
				/>
				<span class="perm__spacer" />
				<UButton
					size="sm"
					color="neutral"
					variant="outline"
					class="perm__deny"
					@click="deny"
				>
					{{ t("dms_assistant.panel.approvals.deny") }}
					<UKbd value="N" size="sm" />
				</UButton>
				<UButton
					size="sm"
					:color="isDestructive ? 'error' : 'secondary'"
					class="perm__allow"
					:disabled="!canAllow"
					@click="allow"
				>
					{{ text.allowLabel }}
					<UKbd v-if="!isDestructive" value="↵" size="sm" />
				</UButton>
			</div>
		</template>
	</div>
</template>

<style scoped>
.perm {
	border: 1px solid var(--ui-border-accented);
	border-radius: var(--ai-radius-md);
	background: var(--ui-bg-elevated);
	box-shadow: var(--dms-shadow-card);
	overflow: hidden;
}

.perm.is-focused {
	border-color: var(--dms-warning-line);
	box-shadow: 0 0 0 3px var(--dms-warning-tint);
}

.perm__dialog {
	margin: 0 12px 8px;
	font-size: 12px;
	color: var(--ui-text-muted);
}

.perm__dialog p {
	margin: 2px 0 0;
}

.perm.is-danger {
	border-color: var(--dms-error-line);
}

.perm.is-danger.is-focused {
	box-shadow: 0 0 0 3px var(--dms-error-tint);
}

.perm__head {
	display: flex;
	align-items: flex-start;
	gap: 10px;
	padding: 11px 12px;
}

.perm.is-focused .perm__head {
	padding-bottom: 0;
}

.perm__icon {
	display: grid;
	place-items: center;
	width: 28px;
	height: 28px;
	flex: none;
	border-radius: var(--ai-radius-sm);
	background: var(--dms-warning-tint);
	color: var(--ui-warning);
	font-size: 16px;
}

.perm__icon[data-kind="destructive"] {
	background: var(--dms-error-tint);
	color: var(--ui-error);
}

.perm__icon[data-kind="builder"] {
	background: var(--dms-accent-tint);
	color: var(--dms-accent);
}

.perm__titles {
	flex: 1;
	min-width: 0;
}

.perm__title {
	font-size: 13px;
	font-weight: 600;
	line-height: 1.35;
	color: var(--ui-text-highlighted);
	overflow-wrap: anywhere;
}

.perm__sub {
	margin-top: 2px;
	font: 450 11.5px var(--ai-font-mono);
	color: var(--ui-text-muted);
	overflow-wrap: anywhere;
}

.perm__why {
	margin: 0;
	padding: 8px 12px 0 50px;
	font-size: 12.5px;
	line-height: 1.5;
	color: var(--ui-text-muted);
}

.perm__body {
	display: grid;
	gap: 8px;
	padding: 10px 12px 0;
}

.perm__body:empty {
	display: none;
}

.perm__cmd {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 8px 10px;
	border: 1px solid var(--ui-border);
	border-radius: var(--ai-radius-sm);
	background: var(--dms-bg-field);
	font: 500 12px var(--ai-font-mono);
	color: var(--ui-text-highlighted);
	overflow-wrap: anywhere;
}

.perm__prompt {
	color: var(--ui-text-dimmed);
}

.perm__confirm {
	display: grid;
	gap: 6px;
	font-size: 12px;
	color: var(--ui-text-toned);
}

.perm__kv {
	display: grid;
	grid-template-columns: minmax(56px, max-content) minmax(0, 1fr);
	gap: 3px 10px;
	margin: 0;
	padding: 8px 10px;
	border: 1px solid var(--ui-border);
	border-radius: var(--ai-radius-sm);
	background: var(--dms-bg-field);
	font: 450 11.5px / 1.5 var(--ai-font-mono);
	color: var(--ui-text-toned);
}

.perm__kv dt {
	color: var(--ui-text-dimmed);
	overflow-wrap: anywhere;
}

.perm__kv dd {
	margin: 0;
	overflow-wrap: anywhere;
}

.perm__kv .is-stacked {
	grid-column: 1 / -1;
}

.perm__kv dd.is-stacked + dt {
	margin-top: 4px;
}

.perm__kv.is-full {
	max-height: 320px;
	overflow: auto;
}

.perm__kv.is-full dd {
	white-space: pre-wrap;
}

.perm__scope {
	display: grid;
	gap: 2px;
	padding: 10px 12px 0;
}

.scope-opt {
	display: flex;
	align-items: center;
	gap: 8px;
	min-height: 28px;
	padding: 0 8px;
	border-radius: 6px;
	font-size: 12.5px;
	color: var(--ui-text-toned);
	cursor: pointer;
}

.scope-opt:hover {
	background: var(--ai-bg-hover);
}

.scope-opt input {
	accent-color: var(--ai);
}

.scope-opt__label {
	min-width: 0;
	overflow-wrap: anywhere;
}

.scope-opt small {
	margin-left: auto;
	font: 500 10.5px var(--ai-font-mono);
	color: var(--ui-text-dimmed);
}

.perm__suggest {
	display: grid;
	gap: 6px;
	padding: 10px 12px 0;
}

.perm__suggest-row {
	display: flex;
	justify-content: flex-end;
	gap: 6px;
}

.perm__foot {
	display: flex;
	align-items: center;
	gap: 6px;
	padding: 10px 12px 12px;
}

.perm__spacer {
	flex: 1;
}
</style>
