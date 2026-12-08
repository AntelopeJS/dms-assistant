import { defineComponent, h } from "vue";

/** Nuxt UI's link, drawn as a plain anchor to its `to` with its slot. */
export const ULink = defineComponent({
	name: "ULink",
	inheritAttrs: false,
	props: { to: { type: String, default: "" } },
	setup(props, { slots, attrs }) {
		return () => h("a", { ...attrs, href: props.to }, slots.default?.());
	},
});
