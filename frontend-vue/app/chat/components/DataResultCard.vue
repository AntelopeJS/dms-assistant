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
			<DmsGridTable class="cb-data__table">
				<template #thead>
					<tr>
						<th v-for="column in card.view.columns" :key="column" scope="col">
							{{ column }}
						</th>
					</tr>
				</template>
				<template #tbody>
					<tr v-for="(row, rowIndex) in card.view.rows" :key="rowIndex">
						<td v-for="(cell, cellIndex) in row" :key="cellIndex">
							{{ cell }}
						</td>
					</tr>
				</template>
			</DmsGridTable>
		</div>

		<div v-else-if="card.view.kind === 'pairs'" class="cb-data__scroll">
			<DmsGridTable class="cb-data__table cb-data__table--pairs">
				<template #tbody>
					<tr v-for="pair in card.view.pairs" :key="pair.key">
						<th scope="row">{{ pair.key }}</th>
						<td>{{ pair.value }}</td>
					</tr>
				</template>
			</DmsGridTable>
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
	gap: calc(var(--spacing) * 2);
	min-width: 0;
	padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 3);
	border: var(--border-width-thin) solid var(--dms-assistant-line);
	border-radius: var(--radius-md);
	background: var(--dms-assistant-tint);
	font-size: var(--text-xs);
	line-height: var(--leading-normal);
	color: var(--ui-text-toned);
}

.cb-data__head {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: calc(var(--spacing) * 1) calc(var(--spacing) * 2);
}

.cb-data__icon {
	width: calc(var(--spacing) * 3.5);
	height: calc(var(--spacing) * 3.5);
	flex: none;
	color: var(--ui-assistant);
}

.cb-data__label {
	font: var(--font-weight-semibold) var(--text-3xs) var(--font-mono);
	letter-spacing: var(--tracking-widest);
	text-transform: uppercase;
	color: var(--ui-assistant);
}

.cb-data__hint {
	font-size: var(--text-xs);
	color: var(--ui-text-muted);
}

.cb-data__scroll {
	max-height: calc(var(--spacing) * 65);
	overflow: auto;
	border: var(--dms-card-border-width) solid var(--ui-border);
	border-radius: var(--dms-radius-card);
	background: var(--dms-surface-card);
}

.cb-data__table {
	border-collapse: collapse;
	font-size: var(--text-xs);
}

.cb-data__table :deep(thead) {
	font: inherit;
	letter-spacing: normal;
	text-transform: none;
}

.cb-data__table th,
.cb-data__table td {
	padding: calc(var(--spacing) * 1.25) calc(var(--spacing) * 2.5);
	border-bottom: var(--border-width-thin) solid var(--ui-border);
	text-align: left;
	white-space: nowrap;
}

.cb-data__table thead th {
	position: sticky;
	top: 0;
	background: var(--ui-bg-elevated);
	font-weight: var(--font-weight-semibold);
	color: var(--ui-text-highlighted);
}

.cb-data__table :deep(tbody) > tr:last-child > * {
	border-bottom: 0;
}

.cb-data__table--pairs th {
	font-weight: var(--font-weight-semibold);
	color: var(--ui-text-muted);
}

.cb-data__figure {
	margin: 0;
	font: var(--font-weight-semibold) var(--text-xl) var(--font-mono);
	color: var(--ui-text-highlighted);
	overflow-wrap: anywhere;
}

.cb-data__error {
	display: grid;
	gap: calc(var(--spacing) * 0.5);
	color: var(--ui-error);
	overflow-wrap: anywhere;
}

.cb-data__json {
	max-height: calc(var(--spacing) * 65);
	margin: 0;
	padding: calc(var(--spacing) * 2) calc(var(--spacing) * 2.5);
	overflow: auto;
	border: var(--dms-card-border-width) solid var(--ui-border);
	border-radius: var(--dms-radius-card);
	background: var(--dms-surface-card);
	font: var(--font-weight-medium) var(--text-xs) var(--font-mono);
	color: var(--ui-text-highlighted);
}

.cb-data__warning {
	display: flex;
	gap: calc(var(--spacing) * 1.5);
	margin: 0;
	color: var(--ui-warning);
}

.cb-data__warning-icon {
	width: calc(var(--spacing) * 3.5);
	height: calc(var(--spacing) * 3.5);
	flex: none;
	margin-top: calc(var(--spacing) * 0.5);
}
</style>
