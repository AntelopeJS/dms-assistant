<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watchPostEffect } from "vue";
import { useChatI18n } from "../composables/useChatI18n";
import type { useCopyFeedback } from "../composables/useCopyFeedback";

const props = defineProps<{
	/** Sanitized nodes, shown as a clone whenever a new fragment arrives; nothing until one does. */
	fragment: DocumentFragment | null;
	copyCode?: ReturnType<typeof useCopyFeedback>;
}>();

const host = useTemplateRef<HTMLDivElement>("host");
const { t } = useChatI18n();
const copiedId = computed(() => props.copyCode?.copiedId.value);
const snippets =
	shallowRef<{ target: HTMLElement; text: string; id: string }[]>();

watchPostEffect((onCleanup) => {
	const root = host.value;
	if (!root || !props.fragment) return;
	const fragment = props.fragment.cloneNode(true);
	const nodes = [...fragment.childNodes];
	root.prepend(fragment);
	onCleanup(() => {
		for (const node of nodes) node.remove();
		snippets.value = undefined;
	});

	if (!props.copyCode) return;
	const blocks = root.querySelectorAll("pre");
	if (!blocks.length) return;
	const all = root.parentElement?.querySelectorAll("pre") ?? blocks;
	const offset = [...all].indexOf(blocks[0]);
	snippets.value = [...blocks].flatMap((pre, index) => {
		const text = pre.textContent;
		if (!text) return [];
		const target = document.createElement("span");
		target.className = "chat-code-actions";
		pre.prepend(target);
		return { target, text, id: `${offset + index}:${text}` };
	});
});
</script>

<template>
	<div ref="host">
		<Teleport v-for="{ target, text, id } in snippets" :key="id" :to="target">
			<UButton
				size="xs"
				color="neutral"
				variant="ghost"
				aria-live="polite"
				:icon="copiedId === id ? 'i-ph-check' : 'i-ph-copy'"
				:label="
					t(
						copiedId === id
							? 'dms_assistant.common.copied'
							: 'dms_assistant.panel.copy_code',
					)
				"
				@click="copyCode?.copy(text, id)"
			/>
		</Teleport>
	</div>
</template>
