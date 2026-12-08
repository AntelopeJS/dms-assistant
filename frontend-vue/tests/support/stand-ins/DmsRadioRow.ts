import { defineComponent, h, type PropType } from "vue";

const radioValue: PropType<string | number> = [String, Number];

/** The design system's radio row: a label around a real radio, with its slots drawn in order. */
export const DmsRadioRow = defineComponent({
	name: "DmsRadioRow",
	props: {
		modelValue: { type: radioValue },
		value: {
			type: radioValue,
			required: true,
		},
		name: { type: String, default: undefined },
		disabled: { type: Boolean, default: false },
	},
	emits: ["update:modelValue"],
	setup:
		(props, { emit, slots }) =>
		() =>
			h("label", [
				h("input", {
					type: "radio",
					name: props.name,
					value: props.value,
					checked: props.modelValue === props.value,
					disabled: props.disabled,
					onChange: () => emit("update:modelValue", props.value),
				}),
				slots.media?.(),
				slots.leading?.(),
				h("div", slots.label?.()),
				h("div", slots.description?.()),
			]),
});
