import { describe, expect, it } from "vitest";
import {
  isLiveReadItem,
  isMutatingBuilderItem,
  isMutatingItem,
  permissionKindOf,
} from "../../src/agent/item-kinds.js";
import {
  DMS_MCP_TOOL_NAME_PREFIX,
  MCP_TOOL_NAME_PREFIX,
} from "../../src/constants/mcp.js";
import { toolItemOf } from "../../src/providers/tool-items.js";

const dms = (name: string): string => `${DMS_MCP_TOOL_NAME_PREFIX}${name}`;
const callOf = (toolName: string) => toolItemOf(toolName, {});

describe("the kind of a DMS MCP tool", () => {
  it.each([
    "builder_configure_column_groups",
    "builder_set_connection_access",
    "mockup_apply_to_page",
    "mockup_convert_to_component",
    "mockup_link_component",
    "design_update",
    "builder_create_frontend_layer",
    "page_verify_submit",
  ])("counts %s, a listed tool, as a change", (name) => {
    expect(isMutatingBuilderItem(callOf(dms(name)))).toBe(true);
    expect(permissionKindOf(callOf(dms(name)))).toBe("builder");
  });

  it.each([
    "mockup_read_spec",
    "database_project",
    "design_get",
    "mockup_module_catalog",
    "mockup_verify",
  ])("counts %s as a read", (name) => {
    expect(isMutatingBuilderItem(callOf(dms(name)))).toBe(false);
  });

  it("counts a DMS tool the lists do not name as a change, so it is tracked and checkpointed (fails a classifier that leaves it a read)", () => {
    const item = callOf(dms("drop_everything"));
    expect(isMutatingBuilderItem(item)).toBe(true);
    expect(isMutatingItem(item)).toBe(true);
    expect(permissionKindOf(item)).toBe("builder");
  });

  it("leaves a tool of another server unclassified", () => {
    const item = callOf("mcp__other__drop_everything");
    expect(isMutatingBuilderItem(item)).toBe(false);
    expect(permissionKindOf(item)).toBe("other");
  });
});

describe("the tools that read the running app", () => {
  it.each([
    dms("page_verify"),
    dms("page_verify_submit"),
    dms("mockup_verify"),
    dms("builder_map_resources"),
    `${MCP_TOOL_NAME_PREFIX}navigate_to_page`,
    dms("navigate_to_page"),
    "page_verify",
  ])(
    "counts %s as a live read (fails a list that names one prefix only)",
    (name) => {
      expect(isLiveReadItem(callOf(name))).toBe(true);
    },
  );

  it.each([
    dms("builder_add_block"),
    dms("builder_list_resources"),
    `${MCP_TOOL_NAME_PREFIX}get_current_page`,
    "mcp__other__page_verify",
    "Bash",
  ])("leaves %s out, so its call never releases a hold", (name) => {
    expect(isLiveReadItem(callOf(name))).toBe(false);
  });
});
