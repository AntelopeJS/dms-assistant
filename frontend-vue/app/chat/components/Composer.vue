<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import {
	NEWLINE_HOTKEY_MODIFIER,
	SEND_HOTKEY,
} from "../constants/conversation";
import { APPROVAL_MODES } from "../constants/modes";
import { clearOfStrip } from "../constants/strip";
import { useChatI18n } from "../composables/useChatI18n";
import { useComposerAttachments } from "../composables/useComposerAttachments";
import type { CurrentPage } from "../types/conversation";
import type {
	ApprovalMode,
	AssistantMode,
	ConversationModeState,
	ProviderName,
	Scope,
} from "../types/protocol";
import type { ProviderStatus } from "../types/settings";
import {
	formatBytes,
	isInlineImage,
	type PendingAttachment,
} from "../utils/attachments";
import { shortcutLabel } from "../utils/platform";
import { isAcpProvider, providerDisplayName } from "../utils/providers";
import { pageChipLabel } from "../utils/suggestions";
import type { MockupBlock } from "../../runtime/assistant-prompt";

defineOptions({ name: "ChatComposer" });

interface Props {
	isDisabled: boolean;
	isRunning: boolean;
	mode: ConversationModeState;
	provider: ProviderName;
	/** The sidecar's providers: what tier the chat's one is, and what to call it. */
	providers?: readonly ProviderStatus[];
	builderAvailable: boolean;
	/** The assistant modes the user may pick: more than one shows a switch. */
	assistantModes: readonly AssistantMode[];
	page: CurrentPage | null;
	/** The mockup block the next message is about, handed over by the mockup editor. */
	block?: MockupBlock | null;
	/** "9.6k tokens · this chat", "new chat", "offline". */
	usageLabel: string;
	placeholder: string;
}

interface Emits {
	submit: [
		content: string,
		attachments: PendingAttachment[],
		includePage: boolean,
	];
	stop: [];
	setAssistant: [assistant: AssistantMode];
	setScope: [scope: Scope];
	setMode: [mode: ApprovalMode];
	openSettings: [];
	removeBlock: [];
}

interface ModeLook {
	icon: string;
	labelKey: string;
	descriptionKey: string;
	/** Where Codex behaves differently from Claude Code in this mode. */
	codexDescriptionKey?: string;
	/** Where an ACP agent behaves differently from Claude Code in this mode. */
	acpDescriptionKey?: string;
}

const props = withDefaults(defineProps<Props>(), { providers: () => [] });
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const MAX_HEIGHT_PX = 160;
const SCOPES: readonly Scope[] = ["safe", "vibe"];
const MODE_LOOKS: Record<ApprovalMode, ModeLook> = {
	normal: {
		icon: "i-ph-hand-palm",
		labelKey: "dms_assistant.common.mode.normal",
		descriptionKey: "dms_assistant.panel.composer.mode_desc.normal",
		acpDescriptionKey: "dms_assistant.panel.composer.mode_desc.normal_acp",
	},
	auto: {
		icon: "i-ph-seal-check",
		labelKey: "dms_assistant.common.mode.auto",
		descriptionKey: "dms_assistant.panel.composer.mode_desc.auto",
		codexDescriptionKey: "dms_assistant.panel.composer.mode_desc.auto_codex",
		acpDescriptionKey: "dms_assistant.panel.composer.mode_desc.auto_acp",
	},
	acceptEdits: {
		icon: "i-ph-pencil-simple-line",
		labelKey: "dms_assistant.common.mode.acceptEdits",
		descriptionKey: "dms_assistant.panel.composer.mode_desc.acceptEdits",
		acpDescriptionKey: "dms_assistant.panel.composer.mode_desc.acceptEdits_acp",
	},
	plan: {
		icon: "i-ph-list-checks",
		labelKey: "dms_assistant.common.mode.plan",
		descriptionKey: "dms_assistant.panel.composer.mode_desc.plan",
	},
};
const ASSISTANT_LOOKS: Record<AssistantMode, ModeLook> = {
	builder: {
		icon: "i-ph-hammer",
		labelKey: "dms_assistant.panel.composer.assistant.builder",
		descriptionKey: "dms_assistant.panel.composer.assistant.builder_desc",
	},
	analyst: {
		icon: "i-ph-chart-bar",
		labelKey: "dms_assistant.panel.composer.assistant.analyst",
		descriptionKey: "dms_assistant.panel.composer.assistant.analyst_desc",
	},
};
const SCOPE_ICONS: Record<Scope, string> = {
	safe: "i-ph-shield-check",
	vibe: "i-ph-code",
};
const HISTORY_KEY = "j";
const historyKbd = shortcutLabel(HISTORY_KEY);

const draft = ref("");
const isPageIncluded = ref(true);
const isFocused = ref(false);
const textareaRef = ref<{ textareaRef: HTMLTextAreaElement | null } | null>(
	null,
);
const fileInputRef = ref<{ inputRef: HTMLInputElement | null } | null>(null);
const files = useComposerAttachments(t, () => props.isDisabled);

const pageLabel = computed(() => pageChipLabel(props.page));
const isSendDisabled = computed(
	() =>
		props.isDisabled ||
		(draft.value.trim() === "" && files.attachments.value.length === 0),
);
const modeLook = computed(
	() => MODE_LOOKS[props.mode.mode] ?? MODE_LOOKS.normal,
);
const isBuilder = computed(() => props.mode.assistant === "builder");
const assistantLook = computed(() => ASSISTANT_LOOKS[props.mode.assistant]);

watch(
	() => props.page?.path,
	() => (isPageIncluded.value = true),
);

const assistantItems = computed(() => [
	[
		{
			type: "label" as const,
			label: t("dms_assistant.panel.composer.assistant.menu"),
		},
	],
	props.assistantModes.map((assistant) => ({
		label: t(ASSISTANT_LOOKS[assistant].labelKey),
		description: t(ASSISTANT_LOOKS[assistant].descriptionKey),
		icon: ASSISTANT_LOOKS[assistant].icon,
		type: "checkbox" as const,
		checked: props.mode.assistant === assistant,
		disabled: props.isRunning,
		onSelect: (): void => emit("setAssistant", assistant),
	})),
]);

const isAcp = computed(() => isAcpProvider(props.providers, props.provider));

/**
 * The one line the menus of an ACP agent carry: which agent, and why Safe and
 * Plan are not offered. It wraps instead of truncating, as a menu label would.
 */
const acpNote = computed(() => ({
	type: "label" as const,
	label: t("dms_assistant.panel.composer.acp_note", {
		agent: providerDisplayName(t, props.providers, props.provider),
	}),
	class: "max-w-64 font-sans font-normal normal-case tracking-normal",
	ui: { itemLabel: "whitespace-normal text-clip" },
}));

const scopeItems = computed(() => {
	const items = (
		isAcp.value ? SCOPES.filter((scope) => scope !== "safe") : SCOPES
	).map((scope) => ({
		label: t(`dms_assistant.common.scope.${scope}`),
		description: t(
			scope === "safe" && !props.builderAvailable
				? "dms_assistant.panel.composer.scope_desc.safe_unavailable"
				: `dms_assistant.panel.composer.scope_desc.${scope}`,
		),
		icon: SCOPE_ICONS[scope],
		type: "checkbox" as const,
		checked: props.mode.generationMode === scope,
		disabled: scope === "safe" && !props.builderAvailable,
		onSelect: (): void => emit("setScope", scope),
	}));
	return isAcp.value ? [[acpNote.value], items] : items;
});

function modeDescriptionKey(look: ModeLook): string {
	if (isAcp.value) return look.acpDescriptionKey ?? look.descriptionKey;
	return props.provider === "codex"
		? (look.codexDescriptionKey ?? look.descriptionKey)
		: look.descriptionKey;
}

const modeItems = computed(() => [
	[
		{
			type: "label" as const,
			label: t("dms_assistant.panel.composer.mode_menu"),
		},
		...(isAcp.value ? [acpNote.value] : []),
	],
	APPROVAL_MODES.filter((mode) => !isAcp.value || mode !== "plan").map(
		(mode) => ({
			label: t(MODE_LOOKS[mode].labelKey),
			description: t(modeDescriptionKey(MODE_LOOKS[mode])),
			icon: MODE_LOOKS[mode].icon,
			type: "checkbox" as const,
			checked: props.mode.mode === mode,
			onSelect: (): void => emit("setMode", mode),
		}),
	),
	[
		{
			label: t("dms_assistant.panel.composer.default_mode"),
			icon: "i-ph-gear-six",
			onSelect: (): void => emit("openSettings"),
		},
	],
]);

function textareaEl(): HTMLTextAreaElement | null {
	return textareaRef.value?.textareaRef ?? null;
}

function autoGrow(): void {
	const el = textareaEl();
	if (el === null) return;
	el.style.height = "auto";
	el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
}

function submitDraft(): void {
	if (isSendDisabled.value) return;
	emit("submit", draft.value, files.attachments.value, isPageIncluded.value);
	draft.value = "";
	files.clear();
	void nextTick(autoGrow);
}

function onKeydown(event: KeyboardEvent): void {
	if (event.key !== SEND_HOTKEY || event[NEWLINE_HOTKEY_MODIFIER]) return;
	if (event.isComposing) return;
	event.preventDefault();
	submitDraft();
}

function onPaste(event: ClipboardEvent): void {
	const pasted = event.clipboardData?.files;
	if (pasted === undefined || pasted.length === 0) return;
	event.preventDefault();
	void files.add(pasted);
}

function onFileChange(event: Event): void {
	const input = event.target;
	if (!(input instanceof HTMLInputElement)) return;
	if (input.files !== null) void files.add(input.files);
	input.value = "";
}

function setDraft(text: string): void {
	draft.value = text;
	void nextTick(() => {
		autoGrow();
		const el = textareaEl();
		if (el === null) return;
		el.focus();
		el.setSelectionRange(text.length, text.length);
	});
}

defineExpose({
	focus: () => textareaEl()?.focus(),
	setDraft,
});
</script>

<template>
	<form
		class="cb-composer composer"
		@submit.prevent="submitDraft"
		@dragenter="files.onDragEnter"
		@dragover="files.onDragOver"
		@dragleave="files.onDragLeave"
		@drop="files.onDrop"
	>
		<div
			class="cb-input"
			:class="{ 'is-focus': isFocused, 'is-drop': files.isDragging.value }"
		>
			<div
				v-if="
					(page && pageLabel && isPageIncluded) ||
					block ||
					files.attachments.value.length > 0
				"
				class="cb-input__chips"
			>
				<span
					v-if="block"
					class="att is-block"
					:title="`${block.mockup} › ${block.page} › ${block.path}`"
				>
					<UIcon name="i-ph-squares-four" />
					{{ block.type ? `${block.type} · ${block.path}` : block.path }}
					<UButton
						size="xs"
						color="neutral"
						variant="ghost"
						:aria-label="t('dms_assistant.panel.composer.remove_block')"
						@click="emit('removeBlock')"
					>
						<UIcon name="i-ph-x" />
					</UButton>
				</span>
				<span
					v-if="page && pageLabel && isPageIncluded"
					class="att is-page"
					:title="t('dms_assistant.panel.composer.page_chip_hint')"
				>
					<UIcon name="i-ph-browser" />
					{{ pageLabel }}
					<UButton
						size="xs"
						color="neutral"
						variant="ghost"
						:aria-label="t('dms_assistant.panel.composer.remove_page')"
						@click="isPageIncluded = false"
					>
						<UIcon name="i-ph-x" />
					</UButton>
				</span>
				<span v-for="att in files.attachments.value" :key="att.id" class="att">
					<img
						v-if="isInlineImage(att.mimeType) && att.dataUrl"
						:src="att.dataUrl"
						:alt="att.name"
						class="att__thumb"
					/>
					<UIcon v-else name="i-ph-file" />
					<span class="att__name">{{ att.name }}</span>
					<span class="att__size">{{ formatBytes(att.size) }}</span>
					<UButton
						size="xs"
						color="neutral"
						variant="ghost"
						:aria-label="
							t('dms_assistant.panel.composer.remove_file', { name: att.name })
						"
						@click="files.remove(att.id)"
					>
						<UIcon name="i-ph-x" />
					</UButton>
				</span>
			</div>
			<p v-if="files.error.value" class="cb-input__error" role="alert">
				{{ files.error.value }}
			</p>
			<p v-if="files.isDragging.value" class="cb-input__drop">
				{{ t("dms_assistant.panel.composer.drop_files") }}
			</p>
			<UTextarea
				ref="textareaRef"
				v-model="draft"
				variant="none"
				size="sm"
				class="cb-input__field"
				:rows="1"
				:placeholder="placeholder"
				:aria-label="t('dms_assistant.panel.composer.aria')"
				:disabled="isDisabled"
				@keydown="onKeydown"
				@input="autoGrow"
				@paste="onPaste"
				@focus="isFocused = true"
				@blur="isFocused = false"
			/>
			<div class="cb-input__bar">
				<UButton
					size="sm"
					color="neutral"
					variant="ghost"
					square
					icon="i-ph-paperclip"
					class="cb-fixed"
					:disabled="isDisabled"
					:aria-label="t('dms_assistant.panel.composer.attach')"
					:title="t('dms_assistant.panel.composer.attach')"
					@click="fileInputRef?.inputRef?.click()"
				/>
				<UDropdownMenu
					v-if="assistantModes.length > 1"
					:items="assistantItems"
					:content="clearOfStrip({ side: 'top', align: 'start' })"
				>
					<UButton
						color="neutral"
						variant="ghost"
						size="xs"
						class="cb-mode-btn composer-assistant"
						:title="t(assistantLook.descriptionKey)"
					>
						<UIcon :name="assistantLook.icon" />
						<span class="cb-mode-btn__label">
							{{ t(assistantLook.labelKey) }}
						</span>
						<UIcon name="i-ph-caret-down" />
					</UButton>
				</UDropdownMenu>
				<span
					v-else
					class="cb-mode-label composer-assistant-label"
					:title="t(assistantLook.descriptionKey)"
				>
					<UIcon :name="assistantLook.icon" />
					<span class="cb-mode-btn__label">
						{{ t(assistantLook.labelKey) }}
					</span>
				</span>
				<UDropdownMenu
					v-if="isBuilder"
					:items="scopeItems"
					:content="clearOfStrip({ side: 'top', align: 'start' })"
				>
					<UButton
						color="neutral"
						variant="ghost"
						size="xs"
						class="cb-mode-btn"
						:class="{ 'is-safe': mode.generationMode === 'safe' }"
						:title="
							t(
								`dms_assistant.panel.composer.scope_desc.${mode.generationMode}`,
							)
						"
					>
						<UIcon :name="SCOPE_ICONS[mode.generationMode]" />
						<span class="cb-mode-btn__label">
							{{ t(`dms_assistant.common.scope.${mode.generationMode}`) }}
						</span>
						<UIcon name="i-ph-caret-down" />
					</UButton>
				</UDropdownMenu>
				<UDropdownMenu
					v-if="isBuilder"
					:items="modeItems"
					:content="clearOfStrip({ side: 'top', align: 'start' })"
				>
					<UButton
						color="neutral"
						variant="ghost"
						size="xs"
						class="cb-mode-btn"
						:title="t(modeDescriptionKey(modeLook))"
					>
						<UIcon :name="modeLook.icon" />
						<span class="cb-mode-btn__label">{{ t(modeLook.labelKey) }}</span>
						<UIcon name="i-ph-caret-down" />
					</UButton>
				</UDropdownMenu>
				<span class="cb-input__spacer" />
				<UButton
					v-if="isRunning"
					size="sm"
					color="neutral"
					variant="outline"
					square
					icon="i-ph-stop"
					class="cb-fixed composer-stop"
					:aria-label="t('dms_assistant.panel.composer.stop')"
					:title="t('dms_assistant.panel.composer.stop_hint')"
					@click="emit('stop')"
				/>
				<UButton
					type="submit"
					size="sm"
					color="secondary"
					square
					:icon="isRunning ? 'i-ph-queue' : 'i-ph-arrow-up'"
					class="cb-fixed composer-send"
					:disabled="isSendDisabled"
					:aria-label="t('dms_assistant.panel.composer.send')"
					:title="
						t(
							isRunning
								? 'dms_assistant.panel.composer.queue_hint'
								: 'dms_assistant.panel.composer.send',
						)
					"
				/>
			</div>
		</div>
		<UInput
			ref="fileInputRef"
			type="file"
			multiple
			class="cb-composer__file"
			aria-hidden="true"
			tabindex="-1"
			@change="onFileChange"
		/>
		<div class="cb-composer__hint">
			<span>
				<UKbd value="↵" size="sm" />
				{{
					t(
						isRunning
							? "dms_assistant.panel.composer.hint_queue"
							: "dms_assistant.panel.composer.hint_send",
					)
				}}
			</span>
			<span>
				<UKbd value="⇧↵" size="sm" />
				{{ t("dms_assistant.panel.composer.hint_newline") }}
			</span>
			<span v-if="isRunning">
				<UKbd value="esc" size="sm" />
				{{ t("dms_assistant.panel.composer.hint_stop") }}
			</span>
			<span v-else>
				<UKbd :value="historyKbd" size="sm" />
				{{ t("dms_assistant.panel.composer.hint_history") }}
			</span>
			<span class="cb-composer__usage">{{ usageLabel }}</span>
		</div>
	</form>
</template>

<style scoped>
.cb-composer {
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3)
		calc(var(--spacing) * 3);
}

.cb-input {
	container: cb-composer / inline-size;
	border: 1px solid var(--ui-border-accented);
	border-radius: var(--radius-lg);
	background: var(--dms-bg-field);
	transition:
		border-color 150ms,
		box-shadow 150ms;
}

.cb-input.is-focus {
	border-color: var(--dms-assistant-line);
	color: var(--ui-assistant);
	box-shadow: var(--shadow-halo-sm);
}

:where(.cb-input.is-focus) > * {
	color: var(--ui-text);
}

.cb-input.is-drop {
	border-style: dashed;
	border-color: var(--ui-assistant);
	background: var(--dms-assistant-tint);
}

.cb-input__chips {
	display: flex;
	flex-wrap: wrap;
	gap: calc(var(--spacing) * 1.5);
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 2) 0;
}

.att {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	max-width: 100%;
	height: calc(var(--spacing) * 6.5);
	padding: 0 calc(var(--spacing) * 1) 0 calc(var(--spacing) * 1.5);
	border: 1px solid var(--ui-border);
	border-radius: var(--radius-md);
	background: var(--dms-surface-card);
	font-size: var(--text-xs);
	color: var(--ui-text-toned);
}

.att > button {
	font: inherit;
	display: grid;
	place-items: center;
	width: calc(var(--spacing) * 4.5);
	height: calc(var(--spacing) * 4.5);
	padding: 0;
	border: 0;
	border-radius: var(--radius-sm);
	background: transparent;
	color: var(--ui-text-dimmed);
	cursor: pointer;
}

.att > button:hover {
	background: var(--ui-bg-elevated);
	color: var(--ui-text-highlighted);
}

.att.is-page {
	border-color: var(--dms-accent-line);
	background: var(--dms-accent-tint);
	color: var(--dms-accent);
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
}

.att.is-block {
	border-color: var(--dms-assistant-line);
	background: var(--dms-assistant-tint);
	color: var(--ui-assistant);
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
}

.att__thumb {
	width: calc(var(--spacing) * 4.5);
	height: calc(var(--spacing) * 4.5);
	border-radius: var(--radius-sm);
	object-fit: cover;
}

.att__name {
	max-width: calc(var(--spacing) * 40);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.att__size {
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}

.cb-input__error,
.cb-input__drop {
	margin: calc(var(--spacing) * 1.5) calc(var(--spacing) * 2.5) 0;
	font-size: var(--text-xs);
}

.cb-input__error {
	color: var(--ui-error);
}

.cb-input__drop {
	color: var(--ui-assistant);
	font-weight: var(--font-weight-semibold);
}

.cb-input__field {
	display: flex;
	width: 100%;
}

.cb-input__field :deep(textarea) {
	display: block;
	width: 100%;
	min-height: calc(var(--spacing) * 11);
	max-height: calc(var(--spacing) * 40);
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3)
		calc(var(--spacing) * 1);
	border: 0;
	outline: 0;
	resize: none;
	background: transparent;
	color: var(--ui-text-highlighted);
	font: inherit;
	font-size: var(--text-sm);
	line-height: var(--leading-normal);
}

.cb-input__field :deep(textarea)::placeholder {
	color: var(--ui-text-dimmed);
}

.cb-input__bar {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 1);
	padding: calc(var(--spacing) * 1) calc(var(--spacing) * 1.5)
		calc(var(--spacing) * 1.5);
}

.cb-input__spacer {
	flex: 1;
}

.cb-fixed {
	flex-shrink: 0;
}

.cb-mode-btn {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.25);
	height: calc(var(--spacing) * 6.5);
	padding: 0 calc(var(--spacing) * 2);
	border: 1px solid transparent;
	border-radius: var(--radius-md);
	background: transparent;
	color: var(--ui-text-muted);
	font-size: var(--text-xs);
	font-weight: var(--font-weight-semibold);
	white-space: nowrap;
	cursor: pointer;
	min-width: 0;
	position: relative;
}

.cb-mode-btn:hover {
	background: var(--ui-bg-elevated);
	color: var(--ui-text-highlighted);
}

.cb-mode-label {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.25);
	height: calc(var(--spacing) * 6.5);
	padding: 0 calc(var(--spacing) * 2);
	color: var(--ui-text-muted);
	font-size: var(--text-xs);
	font-weight: var(--font-weight-semibold);
	white-space: nowrap;
	min-width: 0;
	position: relative;
}

.cb-mode-btn__label {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
}

@container cb-composer (width < 560px) {
	.cb-mode-btn__label {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
}

.cb-mode-btn.is-safe {
	color: var(--ui-success);
}

.cb-composer__file {
	display: none;
}

.cb-composer__hint {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: calc(var(--spacing) * 1) calc(var(--spacing) * 2.5);
	margin-top: calc(var(--spacing) * 1.75);
	padding: 0 calc(var(--spacing) * 0.5);
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	color: var(--ui-text-dimmed);
}

.cb-composer__hint > span {
	display: inline-flex;
	align-items: center;
	gap: calc(var(--spacing) * 0.75);
}

.cb-composer__usage {
	margin-left: auto;
}
</style>
