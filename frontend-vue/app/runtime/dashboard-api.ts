import type { ChatApi } from "../chat/composables/useChangeSetActions";
import { JSON_CONTENT_TYPE } from "./constants";
import { OWNER_UI_HEADERS } from "./owner-ui";

export type AuthFetch = ReturnType<typeof useAuthFetch>["$authFetch"];

type PostBody = Parameters<ChatApi["post"]>[1];

/** The options of a POST that sends `body`, already JSON, as the dashboard's requests carry it. */
export function jsonPost(body: string) {
	return {
		method: "POST" as const,
		body,
		headers: { "content-type": JSON_CONTENT_TYPE, ...OWNER_UI_HEADERS },
	};
}

/** The backend's routes, asked as the signed-in user. */
export function createApi($authFetch: AuthFetch): ChatApi {
	return {
		get: <T>(path: string) => $authFetch<T>(path),
		post: <T>(path: string, body?: PostBody) =>
			$authFetch<T>(path, jsonPost(JSON.stringify(body ?? {}))),
	};
}
