import { defineComponent, h, type PropType } from "vue";

interface MenuItem {
	type?: string;
	label?: string;
	description?: string;
	color?: string;
	onSelect?: () => void;
}

const menuContent: PropType<{
	collisionPadding?: { right?: number };
	collisionBoundary?: Element;
}> = Object;
const menuUi: PropType<{ content?: string }> = Object;
const menuItems: PropType<Array<MenuItem | MenuItem[]>> = Array;

/** A menu drawn open, each item a button, so tests can pick one. */
export const UDropdownMenu = defineComponent({
	name: "UDropdownMenu",
	props: {
		items: { type: menuItems, default: () => [] },
		content: { type: menuContent, default: () => ({}) },
		ui: { type: menuUi, default: () => ({}) },
	},
	emits: ["update:open"],
	setup(props, { slots, emit }) {
		const flat = (): MenuItem[] => props.items.flat(2);
		return () =>
			h(
				"div",
				{
					class: "u-dropdown",
					"data-boundary": props.content.collisionBoundary?.className,
					"data-content-class": props.ui.content,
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
											"data-color": item.color,
											onClick: item.onSelect,
										},
										item.label,
									),
					),
				],
			);
	},
});
