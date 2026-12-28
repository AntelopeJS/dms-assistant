export const SKILL_NAME_COLLISION_WARNING =
  "[dms-assistant] duplicate skill names across modules; Codex keys skills by bare name and keeps only one:";

export const SKILL_OUTSIDE_LINK_WARNING =
  "[dms-assistant] not loaded, because each links outside the skills folder of its package:";

export const SKILL_FILE_NAME = "SKILL.md";

/** The module name of the machine-local source, `~/.claude/skills`. The host gives no package this name. */
export const LOCAL_SKILLS_PROVENANCE = "local";

export const LOAD_SKILL_TOOL_NAME = "load_skill";
export const LOAD_SKILL_TOOL_DESCRIPTION =
  "Loads one of the skills listed in your instructions. Without `file`, returns the skill's instructions and the list of the other files it carries. With `file`, returns that file of the skill's folder, as the instructions or that list name it.";

/** What the agent reads in place of an inline shell line: `!` followed by a command in backticks. */
export const SHELL_LINE_PLACEHOLDER =
  "[shell command execution disabled by policy]";
export const INLINE_SHELL_LINE = /!`([^`]+)`/g;

export const LOAD_SKILL_FILES_HEADING =
  "Other files of this skill, as paths relative to its folder. Read one with load_skill and `file`:";
export const LOAD_SKILL_MAX_LISTED_FILES = 200;
export const LOAD_SKILL_UNKNOWN_PREFIX =
  "Unknown skill. The skills served are: ";
export const LOAD_SKILL_FILE_REFUSED_OUTSIDE =
  "Refused: that file lies outside the skill's folder.";
export const LOAD_SKILL_FILE_REFUSED_SECRET =
  "Refused: that file holds secrets.";
export const LOAD_SKILL_FILE_NOT_FOUND =
  "That file does not exist in the skill's folder.";
export const LOAD_SKILL_FILE_NOT_A_FILE = "That path is not a file.";
