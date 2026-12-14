import { CONNECT_LINK, ONBOARDING_QUERY_PARAM } from "./public";

/** Whether a dashboard address asks for the connect block: `?assistant=connect`. */
export function isConnectLink(href: string): boolean {
	return (
		new URL(href).searchParams.get(ONBOARDING_QUERY_PARAM) === CONNECT_LINK
	);
}
