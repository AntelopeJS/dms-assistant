import { defineComponent, h, type PropType } from "vue";

interface MenuItem {
	type?: string;
	label?: string;
	description?: string;
	onSelect?: () => void;
}

const menuContent: PropType<{
	collisionPadding?: { right?: number };
	style?: { maxWidth?: string };
}> = Object;
const menuItems: PropType<Array<MenuItem | MenuItem[]>> = Array;

/** A menu drawn open, each item a button, so tests can pick one. */
export const UDropdownMenu = defineComponent({
	name: "UDropdownMenu",
	props: {
		items: { type: menuItems, default: () => [] },
		content: { type: menuContent, default: () => ({}) },
	},
	emits: ["update:open"],
	setup(props, { slots, emit }) {
		const flat = (): MenuItem[] => props.items.flat(2);
		return () =>
			h(
				"div",
				{
					class: "u-dropdown",
					"data-max-width": props.content.style?.maxWidth,
					onToggle: () => emit("update:open", true),
					"data-collision-padding-right": props.content.collisionPadding?.right,
				},
				[
					slots.default?.(),
					...flat().map((item) =>
						item.type === "label"
							? h("p", { class: "u-dropdown-label" }, item.label)
							: item.onSelect === undefined
								? null
								: h(
										"button",
										{
											class: "u-dropdown-item",
											type: "button",
											"data-description": item.description,
											onClick: item.onSelect,
										},
										item.label,
									),
					),
				],
			);
	},
});
