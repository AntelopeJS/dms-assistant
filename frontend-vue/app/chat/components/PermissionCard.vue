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
	fullArgumentRows,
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
/** The previews whose rows show their values in full, in a box that scrolls. */
const FULL_PREVIEWS: ReadonlySet<string> = new Set([
	"action",
	"generic",
	"held",
]);
const CONFIRM_UI = {
	container: "mt-0",
	label: "text-xs font-normal text-toned",
};

const scope = ref<string | number | undefined>(ONCE_SCOPE);
const isSuggesting = ref(false);
const feedback = ref("");
const typedName = ref("");

const scopeGroup = computed(() => `scope-${props.request.requestId}`);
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
		return fullArgumentRows(preview.value.details);
	if (preview.value.type === "generic")
		return fullArgumentRows(preview.value.args);
	if (preview.value.type === "held_tool")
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

/** A deletion takes a click on its button: no key hint offers another way. */
function allowByKey(): void {
	if (!isDestructive.value) allow();
}

function deny(): void {
	emit("answer", { decision: "deny" });
}

function sendSuggestion(): void {
	const value = feedback.value.trim();
	if (value === "") return;
	emit("answer", { decision: "deny", feedback: value });
}

onMounted(() => emit("handle", { allow: allowByKey, deny }));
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
						'is-full': FULL_PREVIEWS.has(preview.type),
					}"
				>
					<template v-for="arg in argumentRows" :key="arg.name">
						<dt :class="{ 'is-stacked': arg.isStacked }">{{ arg.name }}</dt>
						<dd :class="{ 'is-stacked': arg.isStacked }">{{ arg.value }}</dd>
					</template>
				</dl>
				<UFormField
					v-if="confirmText"
					size="sm"
					class="perm__confirm"
					:ui="CONFIRM_UI"
				>
					<template #label>
						{{ t("dms_assistant.panel.approvals.type_to_confirm_before") }}
						<code class="inline-code">{{ confirmText }}</code>
						{{ t("dms_assistant.panel.approvals.type_to_confirm_after") }}
					</template>
					<UInput
						v-model="typedName"
						size="sm"
						class="perm__confirm-input"
						:placeholder="confirmText"
						autocomplete="off"
						spellcheck="false"
					/>
				</UFormField>
			</div>

			<div
				v-if="!request.alwaysAsk && scopes.length > 0"
				class="perm__scope"
				role="radiogroup"
				:aria-label="t('dms_assistant.panel.approvals.scope_label')"
			>
				<DmsRadioRow
					v-model="scope"
					class="scope-opt"
					:name="scopeGroup"
					:value="ONCE_SCOPE"
				>
					<template #label>{{ text.onceLabel }}</template>
				</DmsRadioRow>
				<DmsRadioRow
					v-for="option in scopes"
					:key="option.id"
					v-model="scope"
					class="scope-opt"
					:name="scopeGroup"
					:value="option.id"
				>
					<template #label>
						<span class="scope-opt__label">{{ option.label }}</span>
					</template>
					<template #description>
						{{ t("dms_assistant.panel.approvals.this_chat") }}
					</template>
				</DmsRadioRow>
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
				<div class="perm__actions">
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
			</div>
		</template>
	</div>
</template>

<style scoped>
.perm {
	border: var(--border-width-thin) solid var(--ui-border-accented);
	border-radius: var(--radius-lg);
	background: var(--ui-bg-elevated);
	box-shadow: var(--dms-control-shadow);
	overflow: hidden;
}

.perm.is-focused {
	border-color: var(--dms-warning-line);
	color: var(--ui-warning);
	box-shadow: var(--shadow-halo-sm);
}

:where(.perm.is-focused) > * {
	color: var(--ui-text);
}

.perm__dialog {
	margin: 0 calc(var(--spacing) * 3) calc(var(--spacing) * 2);
	font-size: var(--text-xs);
	color: var(--ui-text-muted);
}

.perm__dialog p {
	margin: calc(var(--spacing) * 0.5) 0 0;
}

.perm.is-danger {
	border-color: var(--dms-error-line);
}

.perm.is-danger.is-focused {
	box-shadow: var(--dms-halo-error-sm);
	outline: none;
}

.perm__head {
	display: flex;
	align-items: flex-start;
	gap: calc(var(--spacing) * 2.5);
	padding: calc(var(--spacing) * 2.75) calc(var(--spacing) * 3);
}

.perm.is-focused .perm__head {
	padding-bottom: 0;
}

.perm__icon {
	display: grid;
	place-items: center;
	width: calc(var(--spacing) * 7);
	height: calc(var(--spacing) * 7);
	flex: none;
	border-radius: var(--radius-md);
	background: var(--dms-warning-tint);
	color: var(--ui-warning);
	font-size: var(--text-base);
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
	font-size: var(--text-md);
	font-weight: var(--font-weight-semibold);
	line-height: var(--leading-snug);
	color: var(--ui-text-highlighted);
	overflow-wrap: anywhere;
}

.perm__sub {
	margin-top: calc(var(--spacing) * 0.5);
	font: var(--font-weight-medium) var(--text-xs) var(--font-mono);
	color: var(--ui-text-muted);
	overflow-wrap: anywhere;
}

.perm__why {
	margin: 0;
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 3) 0
		calc(var(--spacing) * 12.5);
	font-size: var(--text-xs);
	line-height: var(--leading-normal);
	color: var(--ui-text-muted);
}

.perm__body {
	display: grid;
	gap: calc(var(--spacing) * 2);
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3) 0;
}

.perm__body:empty {
	display: none;
}

.perm__cmd {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 2);
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 2.5);
	border: var(--border-width-thin) solid var(--ui-border);
	border-radius: var(--radius-md);
	background: var(--dms-bg-field);
	font: var(--font-weight-medium) var(--text-xs) var(--font-mono);
	color: var(--ui-text-highlighted);
	overflow-wrap: anywhere;
}

.perm__prompt {
	color: var(--ui-text-dimmed);
}

.perm__confirm {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
}

.perm__kv {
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
	margin-top: calc(var(--spacing) * 1);
}

.perm__kv.is-full {
	max-height: calc(var(--spacing) * 80);
	overflow: auto;
}

.perm__kv.is-full dd {
	white-space: pre-wrap;
}

.perm__scope {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3) 0;
}

.scope-opt__label {
	min-width: 0;
	overflow-wrap: anywhere;
}

.perm__suggest {
	display: grid;
	gap: calc(var(--spacing) * 1.5);
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3) 0;
}

.perm__suggest-row {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: calc(var(--spacing) * 1.5);
}

/*
 * wrap-reverse stacks the lines upwards: when the two answers do not fit
 * beside the suggestion, they keep the top line and the suggestion drops
 * below them.
 */
.perm__foot {
	display: flex;
	flex-wrap: wrap-reverse;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3)
		calc(var(--spacing) * 3);
}

.perm__actions {
	display: flex;
	flex: none;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	margin-left: auto;
}

.perm__actions :deep(button) {
	flex: none;
	white-space: nowrap;
}
</style>
