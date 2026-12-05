import { z } from "zod";
import { MESSAGE_ROLES, TODO_STATUS } from "../constants/conversation";
import type {
	ConversationMessage,
	ToolCallMessage,
} from "../types/conversation";
import type { TodoStep } from "../types/tool-item";

type TodoItemStatus = "pending" | "in_progress" | "completed";

export interface TodoItem {
	content: string;
	status: TodoItemStatus;
	activeForm: string;
}

/** A status the chat does not know reads as pending. */
const TODO_STATUS_SCHEMA: z.ZodType<TodoItemStatus> = z
	.enum([TODO_STATUS.PENDING, TODO_STATUS.IN_PROGRESS, TODO_STATUS.COMPLETED])
	.catch(TODO_STATUS.PENDING);

/** A todo without content is dropped; without a form it reads as its content. */
const TODO_SCHEMA: z.ZodType<TodoItem> = z
	.object({
		content: z.string().min(1),
		status: TODO_STATUS_SCHEMA,
		activeForm: z.string().min(1).optional().catch(undefined),
	})
	.transform(({ content, status, activeForm }) => ({
		content,
		status,
		activeForm: activeForm ?? content,
	}));

function extractTodos(steps: readonly TodoStep[]): TodoItem[] {
	return steps.flatMap((step) => {
		const todo = TODO_SCHEMA.safeParse(step);
		return todo.success ? [todo.data] : [];
	});
}

function todoCallOf(message: ConversationMessage): ToolCallMessage | null {
	return message.role === MESSAGE_ROLES.TOOL && message.item.type === "todo"
		? message
		: null;
}

/** Whether a message updates the agent's steps, which the steps dock draws. */
export function isTodoCall(message: ConversationMessage): boolean {
	return todoCallOf(message) !== null;
}

/** The steps of the latest `todo` item. */
export function latestTodos(messages: ConversationMessage[]): TodoItem[] {
	for (let i = messages.length - 1; i >= 0; i--) {
		const call = todoCallOf(messages[i]);
		if (call === null || call.item.type !== "todo") continue;
		return extractTodos(call.item.todos);
	}
	return [];
}
