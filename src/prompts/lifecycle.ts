import {
  Hook,
  type MemberRemovedHookPayload,
  RegisterHook,
  RegisterTenantDataExportContributor,
  UnregisterHook,
} from "@antelopejs/interface-dms/hooks";
import { TENANT_EXPORT_MODULE_ID } from "../constants/prompts";
import { notifyCreator } from "./notifications";
import { runScheduledPrompt } from "./run";
import {
  createPromptScheduler,
  pauseRemovedMembers,
  type PromptScheduler,
} from "./scheduler";
import { allTenantIds, coreLeaseStore, tenantPromptStore } from "./store";
import { eraseSavedPromptsOf, exportSavedPrompts } from "./user-data";

let scheduler: PromptScheduler | undefined;

function startScheduler(): void {
  if (scheduler !== undefined) return;
  scheduler = createPromptScheduler({
    lease: coreLeaseStore(),
    tenantIds: allTenantIds,
    storeFor: tenantPromptStore,
    run: runScheduledPrompt,
    notify: notifyCreator,
  });
  scheduler.start();
}

function onMemberRemoved(payload: MemberRemovedHookPayload): Promise<void> {
  return pauseRemovedMembers(
    tenantPromptStore(payload.tenantId),
    payload.tenantId,
    payload.userIds,
    notifyCreator,
  );
}

/**
 * Starts the scheduler once the DMS's database is ready, pauses the schedules
 * of members as they are removed, and adds each tenant's saved prompts to its
 * data export.
 */
export function startSavedPrompts(): void {
  RegisterHook(Hook.DATABASE_INITIALIZED, startScheduler);
  RegisterHook(Hook.MEMBER_REMOVED, onMemberRemoved);
  RegisterTenantDataExportContributor(
    TENANT_EXPORT_MODULE_ID,
    exportSavedPrompts,
  );
}

/** Stops the scheduler and its runs, and withdraws the hooks: nothing outlives a reload. */
export async function stopSavedPrompts(): Promise<void> {
  UnregisterHook(Hook.DATABASE_INITIALIZED, startScheduler);
  UnregisterHook(Hook.MEMBER_REMOVED, onMemberRemoved);
  UnregisterHook(Hook.TENANT_DATA_EXPORT, exportSavedPrompts);
  const stopping = scheduler;
  scheduler = undefined;
  await stopping?.stop();
}

/**
 * Erases a deleted user's saved prompts in every workspace, those in
 * `tenantIds` and any they were removed from earlier: first aborts their
 * scheduled runs going on this instance, recording nothing, so none opens a
 * conversation after the erasure; then deletes the prompts and their
 * schedules.
 */
export async function eraseUserPrompts(
  userId: string,
  tenantIds: readonly string[],
): Promise<void> {
  const everyTenant = [...new Set([...tenantIds, ...(await allTenantIds())])];
  await scheduler?.abortRunsOf(userId, everyTenant);
  await eraseSavedPromptsOf(userId, everyTenant);
}
