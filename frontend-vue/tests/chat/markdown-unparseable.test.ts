/**
 * @fileoverview What the renderers return when DOMPurify yields no fragment.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createIncrementalMarkdown,
	renderDocument,
	renderMarkdown,
} from "../../app/chat/utils/markdown";

/** DOMPurify returns null when the parsed document has no body to sanitize. */
function parseWithoutBody(): void {
	vi.spyOn(DOMParser.prototype, "parseFromString").mockImplementation(() =>
		document.implementation.createDocument(null, "empty", null),
	);
}

function expectEmptyFragment(fragment: DocumentFragment): void {
	expect(fragment).toBeInstanceOf(DocumentFragment);
	expect(fragment.childNodes).toHaveLength(0);
}

describe("a sanitizer that yields no fragment", () => {
	beforeEach(parseWithoutBody);
	afterEach(() => vi.restoreAllMocks());

	it("renders model output as an empty fragment, not null", () => {
		expectEmptyFragment(renderMarkdown("hello"));
	});

	it("renders a document as an empty fragment, not null", () => {
		expectEmptyFragment(renderDocument("hello"));
	});

	it("renders the blocks of a stream as empty fragments, not null", () => {
		const { settled, open } =
			createIncrementalMarkdown().render("first\n\nsecond");

		expect(settled).toHaveLength(1);
		for (const block of [...settled, open]) expectEmptyFragment(block);
	});
});
