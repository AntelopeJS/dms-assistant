/** A screen the analysis proposed, as the developer ticked it. */
export interface ChosenScreen {
	relation: string;
	title: string;
}

/** The first message "Generate a first mockup" sends: the connection and the screens ticked. */
export function databaseMockupPrompt(
	connection: string,
	module: string,
	screens: readonly ChosenScreen[],
): string {
	const list = screens
		.map((screen) => `- ${screen.title} (${screen.relation})`)
		.join("\n");
	return `/antelopejs:dms-mockup\nDraft a first live mockup of these screens from the data of connection ${connection}, module ${module}, before building anything. The connection is live and already analysed: do not call builder_analyse_database again. Read the columns and figures a screen needs with database_describe, database_relations and database_profile.\n${list}`;
}
