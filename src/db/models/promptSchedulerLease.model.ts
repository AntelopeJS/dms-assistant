import { randomUUID } from "node:crypto";
import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import { PromptSchedulerLease, promptSchedulerLeaseTableName } from "../tables";

const PromptSchedulerLeaseBase: ReturnType<
  typeof BasicDataModel<PromptSchedulerLease>
> = BasicDataModel(PromptSchedulerLease, promptSchedulerLeaseTableName);

/** The scheduler's lease row, in the core schema. */
export class PromptSchedulerLeaseModel extends PromptSchedulerLeaseBase {
  /**
   * Replaces the lease when its revision is still `expected`: the one write
   * that claims, renews or releases it.
   *
   * @returns Whether this call's patch is the one stored
   */
  async swap(
    id: string,
    expected: string,
    patch: Partial<PromptSchedulerLease>,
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
