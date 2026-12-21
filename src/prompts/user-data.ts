import type { TenantDataExportContribution } from "@antelopejs/interface-dms/hooks";
import { TENANT_EXPORT_MODULE_ID } from "../constants/prompts";
import { tenantPromptStore } from "./store";

/**
 * Erases every prompt `userId` saved in each of `tenantIds`, and with them
 * their schedules, so no run starts as that user again.
 */
export async function eraseSavedPromptsOf(
  userId: string,
  tenantIds: readonly string[],
): Promise<void> {
  await Promise.all(
    tenantIds.map((tenantId) =>
      tenantPromptStore(tenantId).removeByOwner(userId),
    ),
  );
}

/**
 * The `Hook.TENANT_DATA_EXPORT` contributor: every prompt the tenant's
 * members saved, with its owner and its schedule, as `savedPrompts`.
 */
export async function exportSavedPrompts(
  tenantId: string,
): Promise<TenantDataExportContribution> {
  const prompts = await tenantPromptStore(tenantId).listAll();
  return {
    moduleId: TENANT_EXPORT_MODULE_ID,
    data: {
      savedPrompts: prompts.map(
        ({
          _id,
          ownerId,
          name,
          text,
          schedule,
          nextRunAt,
          createdAt,
          updatedAt,
        }) => ({
          _id,
          ownerId,
          name,
          text,
          schedule,
          nextRunAt,
          createdAt,
          updatedAt,
        }),
      ),
    },
  };
}
