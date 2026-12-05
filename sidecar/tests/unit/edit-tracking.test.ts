import { describe, expect, it } from "vitest";
import { toolUse } from "../helpers/tool-items.js";
import { playTurn } from "../helpers/turn-events.js";

describe("the files a turn edited", () => {
  it("are the files of its edits and writes, and only those (fails a tracker that records every call's path)", () => {
    const { editedFiles } = playTurn([
      toolUse("1", "Read", { file_path: "read.ts" }),
      toolUse("2", "Edit", {
        file_path: "edit.ts",
        old_string: "a",
        new_string: "b",
      }),
      toolUse("3", "Write", { file_path: "write.ts", content: "" }),
      toolUse("4", "MultiEdit", { file_path: "multi.ts", edits: [] }),
      toolUse("5", "Bash", { command: "touch bash.ts" }),
      toolUse("6", "Grep", { pattern: "x", path: "src" }),
    ]);
    expect(editedFiles).toEqual(["edit.ts", "write.ts", "multi.ts"]);
  });

  it("include a notebook edit's notebook (fails a tracker that reads only file_path)", () => {
    const { editedFiles } = playTurn([
      toolUse("1", "NotebookEdit", {
        notebook_path: "notes/analysis.ipynb",
        new_source: "print(1)",
      }),
    ]);
    expect(editedFiles).toEqual(["notes/analysis.ipynb"]);
  });

  it("include the file each Codex change names, and where a rename moves it (fails a tracker that reads only a Claude edit's path)", () => {
    const { editedFiles } = playTurn([
      toolUse("1:0", "fileChange", { path: "a.ts", kind: "add" }),
      toolUse("1:1", "fileChange", {
        path: "b.ts",
        kind: "update",
        move_path: "c.ts",
      }),
      toolUse("2", "commandExecution", { command: "touch d.ts" }),
    ]);
    expect(editedFiles).toEqual(["a.ts", "b.ts", "c.ts"]);
  });
});
