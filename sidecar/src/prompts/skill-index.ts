import { MCP_SERVER_KEY } from "../constants/mcp.js";
import { LOAD_SKILL_TOOL_NAME } from "../constants/skills.js";
import type { SkillCatalogItem } from "../skills/build-catalog.js";

const WHITESPACE_RUN = /\s+/g;

const INDEX_INTRODUCTION = `Skills

Before you act on a request that a skill's description covers, load that skill with the ${LOAD_SKILL_TOOL_NAME} tool of the ${MCP_SERVER_KEY} MCP server and follow it. When a skill names one of its files, load that file with the same tool and its \`file\` argument.`;

function skillLine(skill: SkillCatalogItem): string {
  const description = skill.description.replace(WHITESPACE_RUN, " ").trim();
  return `- ${skill.name}: ${description}`;
}

/**
 * What an agent without a skills mechanism of its own is told of the skills its
 * `load_skill` tool serves: one line each, in the order they load. Empty when
 * the tool serves none, so the agent is told of no tool it lacks.
 */
export function buildSkillIndex(skills: readonly SkillCatalogItem[]): string {
  if (skills.length === 0) return "";
  return `${INDEX_INTRODUCTION}\n\n${skills.map(skillLine).join("\n")}`;
}
