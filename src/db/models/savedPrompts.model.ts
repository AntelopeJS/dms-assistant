import { randomUUID } from "node:crypto";
import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import { SavedPrompt, savedPromptsTableName } from "../tables";

const OWNER_INDEX = "ownerId";
const NEXT_RUN_INDEX = "nextRunAt";
const EPOCH = new Date(0);

const SavedPromptBase: ReturnType<typeof BasicDataModel<SavedPrompt>> =
  BasicDataModel(SavedPrompt, savedPromptsTableName);

/** A tenant's saved prompts: open it with `GetModel(SavedPromptModel, tenantId)`. */
export class SavedPromptModel extends SavedPromptBase {
  async listByOwner(ownerId: string): Promise<SavedPrompt[]> {
    const rows = await this.table.getAll(ownerId, OWNER_INDEX).run();
    return rows
      .map((row) => SavedPromptModel.fromDatabase(row))
      .filter((row) => row !== undefined);
  }

  /** Deletes every prompt `ownerId` saved, with its schedule. */
  async deleteByOwner(ownerId: string): Promise<void> {
    await this.table.getAll(ownerId, OWNER_INDEX).delete().run();
  }

  /** The prompts whose schedule is due at `now`: `nextRunAt` set and not after it. */
  async listDue(now: Date): Promise<SavedPrompt[]> {
    const rows = await this.table
      .between(NEXT_RUN_INDEX, EPOCH, new Date(now.getTime() + 1))
      .run();
    return rows
      .map((row) => SavedPromptModel.fromDatabase(row))
      .filter((row) => row !== undefined);
  }

  /**
   * Applies `patch` when the stored revision is still `expected`, the one
   * write every change to a saved prompt goes through.
   *
   * @returns Whether this call's patch is the one stored
   */
  async swap(
    id: string,
    expected: string,
    patch: Partial<SavedPrompt>,
  ): Promise<boolean> {
    const next = randomUUID();
    const outcome = await this.table
      .atomicMutation(id, {
        type: "update",
        revisionField: "revision",
        expectedRevision: expected,
        nextRevision: next,
        patch,
      })
      .run();
    if (outcome === "applied") return true;
    if (outcome === "not-applied") return false;
    return (await this.get(id))?.revision === next;
  }
}
