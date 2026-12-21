import { describe, expect, it, vi } from "vitest";
import {
	launchPrompt,
	launchRequestOf,
	queryWithoutLaunch,
} from "../app/views/utils/prompt-launch";

/** A saved prompt as `/ai/prompts` lists it. */
interface ListedPrompt {
	_id: string;
	name: string;
	text: string;
}

function sessionWith(results: ListedPrompt[]) {
	return {
		openConversation: vi.fn<(conversationId: string) => void>(),
		startSavedPrompt:
			vi.fn<(prompt: { id: string; text: string }, send: boolean) => void>(),
		api: {
			get: vi.fn().mockResolvedValue({ results, total: 1 }),
			post: vi.fn(),
		},
	};
}

describe("the Prompts page's query", () => {
	it("reads a conversation to open before a prompt to run or draft, and nothing from an empty value (fails a notification link that runs a prompt instead)", () => {
		expect(
			launchRequestOf({ conversation: "c1", run: "p1", draft: "p2" }),
		).toEqual({ kind: "open", conversationId: "c1" });
		expect(launchRequestOf({ run: "p1", draft: "p2" })).toEqual({
			kind: "run",
			promptId: "p1",
		});
		expect(launchRequestOf({ draft: ["p2", "p3"] })).toEqual({
			kind: "draft",
			promptId: "p2",
		});
		expect(launchRequestOf({ run: "", search: "x" })).toBeNull();
	});

	it("drops only its own keys, so the table's own query stays (fails a hand-over that wipes the table's search)", () => {
		expect(
			queryWithoutLaunch({ run: "p1", conversation: "c", search: "sales" }),
		).toEqual({ search: "sales" });
	});
});

describe("handing the request to the chat panel", () => {
	it("opens the conversation a notification names", async () => {
		const session = sessionWith([]);
		expect(
			await launchPrompt({ kind: "open", conversationId: "c1" }, session),
		).toBe("done");
		expect(session.openConversation).toHaveBeenCalledWith("c1");
		expect(session.api.get).not.toHaveBeenCalled();
	});

	it("runs or drafts the member's prompt by its id and text (fails a Run that drafts, or a draft that sends)", async () => {
		const session = sessionWith([
			{ _id: "p1", name: "Sales", text: "Sum up the sales" },
		]);
		await launchPrompt({ kind: "run", promptId: "p1" }, session);
		await launchPrompt({ kind: "draft", promptId: "p1" }, session);
		expect(session.api.get).toHaveBeenCalledWith("/ai/prompts");
		expect(session.startSavedPrompt.mock.calls).toEqual([
			[{ id: "p1", text: "Sum up the sales" }, true],
			[{ id: "p1", text: "Sum up the sales" }, false],
		]);
	});

	it("says a prompt the member does not have is not found, and starts nothing (fails a hand-over that runs another prompt or an empty one)", async () => {
		const session = sessionWith([
			{ _id: "p1", name: "Sales", text: "Sum up the sales" },
		]);
		expect(await launchPrompt({ kind: "run", promptId: "gone" }, session)).toBe(
			"not_found",
		);
		expect(session.startSavedPrompt).not.toHaveBeenCalled();
	});
});
