import { defineComponent, h, ref } from "vue";

export const UTextarea = defineComponent({
	name: "UTextarea",
	props: { modelValue: { type: String, default: "" } },
	emits: ["update:modelValue"],
	setup(props, { emit, expose }) {
		const textareaRef = ref<HTMLTextAreaElement | null>(null);
		expose({ textareaRef });
		return () =>
			h("textarea", {
				ref: textareaRef,
				class: "u-textarea",
				value: props.modelValue,
				onInput: (event: Event) => {
					if (event.target instanceof HTMLTextAreaElement) {
						emit("update:modelValue", event.target.value);
					}
				},
			});
	},
});
