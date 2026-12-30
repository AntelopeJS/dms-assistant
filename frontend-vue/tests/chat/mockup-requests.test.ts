import { describe, expect, it } from "vitest";
import {
	type MockupRequest,
	mockupRequestMessage,
} from "../../app/chat/utils/mockup-requests";
import en from "../../i18n/locales/dms-assistant-panel-en-GB.json";
import fr from "../../i18n/locales/dms-assistant-panel-fr-FR.json";
import { createTestI18n } from "../support/i18n";

const LOCALES = { en, fr };

function message(locale: keyof typeof LOCALES, request: MockupRequest) {
	return mockupRequestMessage(request, createTestI18n(LOCALES[locale]).t);
}

const RESOLVE_REQUEST: MockupRequest = {
	kind: "resolve-comments",
	mockup: "shop-admin",
};

describe("how a mockup request names its mockup", () => {
	it("puts the title beside the folder name when they differ (fails when the title or the name is dropped)", () => {
		const build: MockupRequest = {
			kind: "build",
			mockup: "shop-admin",
			title: "Shop admin",
		};
		const resolve: MockupRequest = {
			kind: "resolve-comments",
			mockup: "shop-admin",
			title: "Shop admin",
		};
		expect(message("en", build)).toMatch(
			/^\/dms-mockup-build\nBuild the mockup “Shop admin” \(shop-admin\) into real pages/,
		);
		expect(message("en", resolve)).toMatch(
			/^\/dms-mockup\nResolve the open comments of the mockup “Shop admin” \(shop-admin\), /,
		);
		expect(message("fr", build)).toMatch(
			/^\/dms-mockup-build\nConstruis la maquette « Shop admin » \(shop-admin\) en vraies pages/,
		);
		expect(message("fr", resolve)).toMatch(
			/^\/dms-mockup\nRésous les commentaires ouverts de la maquette « Shop admin » \(shop-admin\), /,
		);
	});

	it("names the mockup alone when it has no title of its own, as dms 0.20.x sends it (fails when an absent, blank or same title is shown)", () => {
		const titles = [undefined, "", "  ", "shop-admin"];
		for (const title of titles) {
			const request: MockupRequest = { kind: "build", mockup: "shop-admin" };
			if (title !== undefined) request.title = title;
			expect(message("en", request)).toMatch(
				/^\/dms-mockup-build\nBuild the mockup “shop-admin” into real pages/,
			);
			expect(message("fr", request)).toMatch(
				/^\/dms-mockup-build\nConstruis la maquette « shop-admin » en vraies pages/,
			);
		}
	});
});

describe("the request that resolves a mockup's comments", () => {
	const RULE = {
		en: [
			"read every open comment of every page first",
			"in one round",
			"with your recommendation",
			"Change nothing before I have answered",
			"sum up what you will change",
			"wait for my yes before you patch the spec and resolve the comments",
		],
		fr: [
			"lis d’abord tous les commentaires ouverts de toutes les pages",
			"en un seul tour",
			"avec ta recommandation",
			"Ne change rien avant que j’aie répondu",
			"résume ce que tu vas changer",
			"attends mon oui avant de modifier la spec et de résoudre les commentaires",
		],
	};

	it("leads with the dms-mockup skill line, names the mockup and states the whole rule, in every locale (fails when the skill line or the mockup is dropped, or a part of the rule is lost or reordered)", () => {
		for (const locale of ["en", "fr"] as const) {
			const text = message(locale, RESOLVE_REQUEST);
			expect(text.startsWith("/dms-mockup\n")).toBe(true);
			expect(text).toContain("shop-admin");
			const parts = RULE[locale].map((part) => text.indexOf(part));
			expect(parts.every((index) => index >= 0)).toBe(true);
			expect([...parts].sort((a, b) => a - b)).toEqual(parts);
		}
	});

	it("lists no patch-then-resolve steps, which would override the skill (fails when the tool steps come back)", () => {
		for (const locale of ["en", "fr"] as const)
			expect(message(locale, RESOLVE_REQUEST)).not.toMatch(
				/mockup_(patch_spec|resolve_annotation)/,
			);
	});
});

describe("the request that builds a mockup", () => {
	it("asks for a link to each page built, in every locale (fails when a locale drops the links)", () => {
		const builds: MockupRequest[] = [
			{ kind: "build", mockup: "bikes" },
			{ kind: "build", mockup: "bikes", pageRef: "/shop/board" },
		];
		for (const request of builds) {
			expect(message("en", request)).toMatch(
				/Markdown link to (each|that) page/,
			);
			expect(message("fr", request)).toMatch(
				/lien Markdown vers (chaque|cette) page/,
			);
		}
	});

	it("forbids building another block in place of one it cannot build, and asks for it to be reported, in every locale (fails when a build may swap a percentage KPI for a count)", () => {
		const builds: MockupRequest[] = [
			{ kind: "build", mockup: "bikes" },
			{ kind: "build", mockup: "bikes", pageRef: "/shop/board" },
		];
		for (const request of builds) {
			expect(message("en", request)).toMatch(
				/build nothing else in its place and tell me which block and why/,
			);
			expect(message("fr", request)).toMatch(
				/ne construis rien d’autre à sa place et dis-moi lequel et pourquoi/,
			);
		}
	});
});

describe("the skill a mockup build leads with", () => {
	it("is the build skill, in every locale (fails when a build swaps or drops its skill)", () => {
		const builds: MockupRequest[] = [
			{ kind: "build", mockup: "bikes" },
			{ kind: "build", mockup: "bikes", pageRef: "/shop/board" },
		];
		for (const locale of ["en", "fr"] as const) {
			for (const request of builds)
				expect(message(locale, request).split("\n")[0]).toBe(
					"/dms-mockup-build",
				);
		}
	});
});
