import { describe, expect, it } from "vitest";
import type {
	MappingProposal,
	ProposedResource,
} from "../builder/app/runtime/database-types";
import { screensOf } from "../app/onboarding/analysis";
import { proposedRelation } from "./support/database-connect";

/** A relation the analysis maps for stats only, by a rule of the given kind. */
function statsOnly(
	relation: string,
	rule: string,
	kind: "fact" | "default",
): ProposedResource {
	return {
		...proposedRelation(relation),
		tableView: { value: false, rule, kind },
	};
}

/**
 * The analysis of the PostgreSQL shop sample: R6 and R7 give seven relations a TableView, R8 maps
 * payments, returns, subscriptions and support tickets for stats only, and order items is a
 * `purpose` question. A link table (R5) and a keyless relation (R2) stand for the catalog facts no
 * page can override.
 */
const SHOP: MappingProposal = {
	connection: "shop",
	module: "m",
	database: { engine: "postgresql", role: "reader", writes: "none" },
	resources: [
		...[
			"public.customers",
			"public.categories",
			"public.products",
			"public.coupons",
			"public.orders",
			"public.shipments",
			"public.reviews",
		].map(proposedRelation),
		...[
			"public.payments",
			"public.returns",
			"public.subscriptions",
			"public.support_tickets",
		].map((relation) => statsOnly(relation, "R8", "default")),
		statsOnly("public.product_tags", "R5", "fact"),
		statsOnly("public.audit_log", "R2", "fact"),
	],
	excluded: [],
	mapped: [],
	open: [
		{
			id: "purpose:public.order_items",
			kind: "purpose",
			relation: "public.order_items",
			question: "What should public.order_items become?",
			options: [],
			proposed: null,
			resource: proposedRelation("public.order_items"),
		},
	],
};

function ticked(proposal: MappingProposal): Set<string> {
	return new Set(
		screensOf(proposal)
			.filter((screen) => screen.ticked)
			.map((screen) => screen.relation),
	);
}

describe("Screens proposed for the shop sample", () => {
	it("pre-ticks the eleven screens the analysis proposes, the four proposed for stats only included (fails when a stats-only default is not offered as a screen)", () => {
		expect(ticked(SHOP).size).toBe(11);
	});

	it("lists no screen for a relation the catalog keeps from a page (fails when a link table or a keyless relation is offered as a screen)", () => {
		const relations = screensOf(SHOP).map((screen) => screen.relation);

		for (const relation of ["public.product_tags", "public.audit_log"]) {
			expect(relations).not.toContain(relation);
		}
	});
});
