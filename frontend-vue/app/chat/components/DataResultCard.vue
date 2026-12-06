<script setup lang="ts">
import { computed } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import { classifyDataResult } from "../utils/data-result";

interface Props {
	content: string;
}

const props = defineProps<Props>();
const { t } = useChatI18n();

const card = computed(() => classifyDataResult(props.content));
</script>

<template>
	<section
		class="cb-data"
		role="note"
		:aria-label="t('dms_assistant.panel.data_result.title')"
	>
		<header class="cb-data__head">
			<UIcon name="i-ph-eye-slash" class="cb-data__icon" />
			<span class="cb-data__label">
				{{ t("dms_assistant.panel.data_result.title") }}
			</span>
			<span class="cb-data__hint">
				{{ t("dms_assistant.panel.data_result.hint") }}
			</span>
		</header>

		<div v-if="card.view.kind === 'table'" class="cb-data__scroll" tabindex="0">
			<table class="cb-data__table">
				<thead>
					<tr>
						<th v-for="column in card.view.columns" :key="column" scope="col">
							{{ column }}
						</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="(row, rowIndex) in card.view.rows" :key="rowIndex">
						<td v-for="(cell, cellIndex) in row" :key="cellIndex">
							{{ cell }}
						</td>
					</tr>
				</tbody>
			</table>
		</div>

		<div v-else-if="card.view.kind === 'pairs'" class="cb-data__scroll">
			<table class="cb-data__table cb-data__table--pairs">
				<tbody>
					<tr v-for="pair in card.view.pairs" :key="pair.key">
						<th scope="row">{{ pair.key }}</th>
						<td>{{ pair.value }}</td>
					</tr>
				</tbody>
			</table>
		</div>

		<p v-else-if="card.view.kind === 'figure'" class="cb-data__figure">
			{{ card.view.text }}
		</p>

		<div v-else-if="card.view.kind === 'error'" class="cb-data__error">
			<b>{{ t("dms_assistant.panel.data_result.error_title") }}</b>
			<span>{{ card.view.detail }}</span>
		</div>

		<pre v-else class="cb-data__json">{{ card.view.text }}</pre>

		<p v-if="card.warning !== undefined" class="cb-data__warning">
			<UIcon name="i-ph-warning" class="cb-data__warning-icon" />
			<span>{{ card.warning }}</span>
		</p>
	</section>
</template>

<style scoped>
.cb-data {
	display: grid;
	gap: 8px;
	min-width: 0;
	padding: 10px 12px;
	border: 1px solid var(--ai-line);
	border-radius: var(--ai-radius-md);
	background: var(--ai-tint);
	font-size: 12.5px;
	line-height: 1.5;
	color: var(--ui-text-toned);
}

.cb-data__head {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 8px;
}

.cb-data__icon {
	width: 14px;
	height: 14px;
	flex: none;
	color: var(--ai);
}

.cb-data__label {
	font: 600 10px var(--ai-font-mono);
	letter-spacing: 0.08em;
	text-transform: uppercase;
	color: var(--ai);
}

.cb-data__hint {
	font-size: 11.5px;
	color: var(--ui-text-muted);
}

.cb-data__scroll {
	max-height: 260px;
	overflow: auto;
	border: 1px solid var(--ui-border);
	border-radius: var(--ai-radius-sm);
	background: var(--dms-surface-card);
}

.cb-data__table {
	width: 100%;
	border-collapse: collapse;
	font-size: 12px;
}

.cb-data__table th,
.cb-data__table td {
	padding: 5px 10px;
	border-bottom: 1px solid var(--ui-border);
	text-align: left;
	white-space: nowrap;
}

.cb-data__table thead th {
	position: sticky;
	top: 0;
	background: var(--ui-bg-elevated);
	font-weight: 600;
	color: var(--ui-text-highlighted);
}

.cb-data__table tbody tr:last-child > * {
	border-bottom: 0;
}

.cb-data__table--pairs th {
	font-weight: 600;
	color: var(--ui-text-muted);
}

.cb-data__figure {
	margin: 0;
	font: 600 22px var(--ai-font-mono);
	color: var(--ui-text-highlighted);
	overflow-wrap: anywhere;
}

.cb-data__error {
	display: grid;
	gap: 2px;
	color: var(--ui-error);
	overflow-wrap: anywhere;
}

.cb-data__json {
	max-height: 260px;
	margin: 0;
	padding: 8px 10px;
	overflow: auto;
	border: 1px solid var(--ui-border);
	border-radius: var(--ai-radius-sm);
	background: var(--dms-surface-card);
	font: 500 11.5px var(--ai-font-mono);
	color: var(--ui-text-highlighted);
}

.cb-data__warning {
	display: flex;
	gap: 6px;
	margin: 0;
	color: var(--ui-warning);
}

.cb-data__warning-icon {
	width: 14px;
	height: 14px;
	flex: none;
	margin-top: 2px;
}
</style>
