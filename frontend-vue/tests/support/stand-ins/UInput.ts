import { defineComponent, h, ref } from "vue";

export const UInput = defineComponent({
	name: "UInput",
	props: { modelValue: { type: String, default: "" } },
	emits: ["update:modelValue"],
	setup(props, { emit, attrs, expose }) {
		const inputRef = ref<HTMLInputElement | null>(null);
		expose({ inputRef });
		return () =>
			h("input", {
				...attrs,
				ref: inputRef,
				value: props.modelValue,
				onInput: (event: Event) => {
					if (event.target instanceof HTMLInputElement) {
						emit("update:modelValue", event.target.value);
					}
				},
			});
	},
});
