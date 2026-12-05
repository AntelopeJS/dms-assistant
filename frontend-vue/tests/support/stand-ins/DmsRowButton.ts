import { defineComponent, h } from "vue";

/** The design system's whole-row button: a plain button around its slot, with the caller's attributes. */
export const DmsRowButton = defineComponent({
	name: "DmsRowButton",
	props: {
		type: { type: String, default: "button" },
		disabled: { type: Boolean, default: false },
	},
	setup(props, { slots }) {
		return () =>
			h("button", { type: props.type, disabled: props.disabled }, [
				slots.default?.(),
			]);
	},
});
