import { defineComponent, h } from "vue";

/** The design system's grid table: a plain table around its head and body slots, with the caller's attributes. */
export const DmsGridTable = defineComponent({
	name: "DmsGridTable",
	setup(_props, { slots }) {
		return () =>
			h("table", [
				slots.thead ? h("thead", slots.thead()) : null,
				h("tbody", slots.tbody?.()),
			]);
	},
});
