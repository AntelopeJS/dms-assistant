<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import { clearOfStrip } from "../constants/strip";
import type { ActiveRule } from "../types/protocol";
import { ruleIcon } from "../utils/permission-view";
import { shortcutLabel } from "../utils/platform";
import type { StatusKind } from "../utils/status-label";

interface Props {
	title: string;
	status: StatusKind;
	/** "Working · 0:14 · Claude Code". */
	statusLabel: string;
	rules: ActiveRule[];
	/**
	 * The user may run the Builder: its rules and the owner's pages (changes,
	 * activity, settings) are offered.
	 */
	hasBuilder: boolean;
}

interface Emits {
	history: [];
	newChat: [];
	close: [];
	navigate: [target: "changes" | "activity" | "settings"];
	revokeRule: [ruleId: string];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useChatI18n();

const HISTORY_KEY = "j";
const TOGGLE_KEY = "k";

const historyTitle = computed(
	() =>
		`${t("dms_assistant.panel.header.history")} · ${shortcutLabel(HISTORY_KEY)}`,
);
const closeTitle = computed(
	() =>
		`${t("dms_assistant.panel.header.close")} · ${shortcutLabel(TOGGLE_KEY, true)}`,
);

const moreItems = computed(() => [
	[
		{
			label: t(
				"dms_assistant.panel.rules.count",
				{ count: props.rules.length },
				props.rules.length,
			),
			icon: "i-ph-key",
			disabled: props.rules.length === 0,
			children: [
				[
					{
						type: "label" as const,
						label: t("dms_assistant.panel.rules.select_to_revoke"),
					},
				],
				props.rules.map((rule) => ({
					label: rule.label || rule.value,
					icon: ruleIcon(rule.kind),
					onSelect: () => emit("revokeRule", rule.id),
				})),
			],
		},
	],
	[
		{
			label: t("dms_assistant.panel.header.open_changes"),
			icon: "i-ph-git-diff",
			onSelect: () => emit("navigate", "changes"),
		},
		{
			label: t("dms_assistant.panel.header.open_activity"),
			icon: "i-ph-clock-counter-clockwise",
			onSelect: () => emit("navigate", "activity"),
		},
		{
			label: t("dms_assistant.panel.header.settings"),
			icon: "i-ph-gear-six",
			onSelect: () => emit("navigate", "settings"),
		},
	],
]);
</script>

<template>
	<header class="cb__head chat-view-header">
		<span class="ai-tile" aria-hidden="true">
			<UIcon name="i-ph-sparkle" />
		</span>
		<div class="cb__title">
			<b>{{ title }}</b>
			<span class="cb__status" :data-status="status" aria-live="polite">
				<span class="cb__dot rounded-full" />
				{{ statusLabel }}
			</span>
		</div>
		<div class="cb__head-actions">
			<UButton
				size="sm"
				color="neutral"
				variant="ghost"
				square
				icon="i-ph-list-bullets"
				:aria-label="t('dms_assistant.panel.header.history')"
				:title="historyTitle"
				@click="emit('history')"
			/>
			<UButton
				size="sm"
				color="neutral"
				variant="ghost"
				square
				icon="i-ph-note-pencil"
				:aria-label="t('dms_assistant.panel.header.new_chat')"
				:title="t('dms_assistant.panel.header.new_chat')"
				@click="emit('newChat')"
			/>
			<UDropdownMenu
				v-if="hasBuilder"
				:items="moreItems"
				:content="clearOfStrip({ align: 'end' })"
			>
				<UButton
					size="sm"
					color="neutral"
					variant="ghost"
					square
					icon="i-ph-dots-three"
					:aria-label="t('dms_assistant.panel.header.more')"
					:title="t('dms_assistant.panel.header.more')"
				/>
			</UDropdownMenu>
			<UButton
				size="sm"
				color="neutral"
				variant="ghost"
				square
				icon="i-ph-x"
				:aria-label="t('dms_assistant.panel.header.close')"
				:title="closeTitle"
				@click="emit('close')"
			/>
		</div>
	</header>
</template>

<style scoped>
/* Same height as the DMS navbar beside the panel, so both bottom borders
   line up: the navbar sizes itself (border included) with this variable. */
.cb__head {
	display: flex;
	flex: none;
	align-items: center;
	gap: calc(var(--spacing) * 2.5);
	height: var(--ui-header-height);
	padding: 0 calc(var(--spacing) * 2) 0 calc(var(--spacing) * 3.5);
	border-bottom: 1px solid var(--ui-border);
}

.ai-tile {
	display: grid;
	place-items: center;
	width: calc(var(--spacing) * 7);
	height: calc(var(--spacing) * 7);
	flex: none;
	border-radius: var(--radius-md);
	background: var(--dms-assistant-tint);
	outline: 1px solid var(--dms-assistant-line);
	outline-offset: -1px;
	color: var(--ui-assistant);
	font-size: var(--text-sm);
}

.cb__title {
	flex: 1;
	min-width: 0;
}

.cb__title b {
	display: block;
	overflow: hidden;
	font-size: var(--text-md);
	font-weight: var(--font-weight-semibold);
	text-overflow: ellipsis;
	white-space: nowrap;
	color: var(--ui-text-highlighted);
}

.cb__status {
	display: flex;
	align-items: center;
	gap: calc(var(--spacing) * 1.5);
	overflow: hidden;
	font: var(--font-weight-medium) var(--text-2xs) var(--font-mono);
	text-overflow: ellipsis;
	white-space: nowrap;
	color: var(--ui-text-muted);
}

.cb__dot {
	width: calc(var(--spacing) * 1.5);
	height: calc(var(--spacing) * 1.5);
	flex: none;
	color: var(--ui-success);
	background: currentColor;
	box-shadow: var(--shadow-glow);
}

.cb__status[data-status="working"] .cb__dot {
	color: var(--ui-assistant);
	animation: dms-assistant-pulse 1.2s ease-in-out infinite;
}

.cb__status[data-status="waiting"] .cb__dot,
.cb__status[data-status="connecting"] .cb__dot {
	color: var(--ui-warning);
}

.cb__status[data-status="offline"] .cb__dot {
	color: var(--ui-error);
	box-shadow: none;
}

.cb__head-actions {
	display: flex;
	align-items: center;
	gap: 1px;
}

@keyframes dms-assistant-pulse {
	50% {
		opacity: 0.35;
	}
}

@media (prefers-reduced-motion: reduce) {
	.cb__status[data-status="working"] .cb__dot {
		animation: none;
	}
}
</style>
