import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { z } from "zod";
import {
  PromptSchedulerLeaseModel,
  SavedPromptModel,
  type StoredSchedule,
} from "../db";
import { SCHEDULER_LEASE_ID } from "../constants/prompts";

/** A saved prompt as stored. */
export interface SavedPromptRecord {
  _id: string;
  revision: string;
  ownerId: string;
  name: string;
  text: string;
  schedule: StoredSchedule | null;
  nextRunAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** What a write may change: every field but the identity and the revision. */
export type SavedPromptPatch = Partial<
  Omit<SavedPromptRecord, "_id" | "revision" | "ownerId" | "createdAt">
>;

/** Another of the member's prompts already holds that name. */
export class DuplicatePromptNameError extends Error {
  constructor() {
    super("duplicate saved prompt name");
    this.name = "DuplicatePromptNameError";
  }
}

/** One tenant's saved prompts. */
export interface PromptStore {
  listAll(): Promise<SavedPromptRecord[]>;
  listByOwner(ownerId: string): Promise<SavedPromptRecord[]>;
  get(id: string): Promise<SavedPromptRecord | undefined>;
  /** @throws DuplicatePromptNameError */
  insert(record: SavedPromptRecord): Promise<void>;
  /**
   * Applies `patch` when the stored revision is still `expected`.
   *
   * @throws DuplicatePromptNameError
   */
  swap(id: string, expected: string, patch: SavedPromptPatch): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  /** Removes every prompt `ownerId` saved, schedules included. */
  removeByOwner(ownerId: string): Promise<void>;
  /** Prompts whose `nextRunAt` is at `now` or before. */
  listDue(now: Date): Promise<SavedPromptRecord[]>;
}

/** The scheduler's lease as stored. */
interface LeaseRecord {
  revision: string;
  holder: string | null;
  expiresAt: Date;
}

/** The one lease row every instance competes for. */
export interface LeaseStore {
  read(): Promise<LeaseRecord | undefined>;
  /** Creates the row; false when another instance created it first. */
  create(record: LeaseRecord): Promise<boolean>;
  swap(
    expected: string,
    patch: Omit<LeaseRecord, "revision">,
  ): Promise<boolean>;
}

const DuplicateKeySchema = z.object({ name: z.literal("DuplicateKeyError") });

function isDuplicateKey(error: unknown): boolean {
  return DuplicateKeySchema.safeParse(error).success;
}

async function translatingDuplicates<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isDuplicateKey(error)) throw new DuplicatePromptNameError();
    throw error;
  }
}

function recordOf(row: SavedPromptRecord): SavedPromptRecord {
  return {
    _id: row._id,
    revision: row.revision,
    ownerId: row.ownerId,
    name: row.name,
    text: row.text,
    schedule: row.schedule ?? null,
    nextRunAt: row.nextRunAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function databasePromptStore(tenantId: string): PromptStore {
  const model = (): SavedPromptModel => GetModel(SavedPromptModel, tenantId);
  return {
    listAll: async () => (await model().getAll()).map(recordOf),
    listByOwner: async (ownerId) =>
      (await model().listByOwner(ownerId)).map(recordOf),
    get: async (id) => {
      const row = await model().get(id);
      return row === undefined ? undefined : recordOf(row);
    },
    insert: (record) =>
      translatingDuplicates(async () => {
        await model().insert(record);
      }),
    swap: (id, expected, patch) =>
      translatingDuplicates(() => model().swap(id, expected, patch)),
    remove: async (id) => (await model().delete(id)) > 0,
    removeByOwner: (ownerId) => model().deleteByOwner(ownerId),
    listDue: async (now) => (await model().listDue(now)).map(recordOf),
  };
}

let promptStoreFor: (tenantId: string) => PromptStore = databasePromptStore;

/** The saved prompts of a tenant, in its own database instance. */
export function tenantPromptStore(tenantId: string): PromptStore {
  return promptStoreFor(tenantId);
}

/** Replaces the tenants' stores with `replacement`, or restores the database's with `undefined`; for tests. */
export function setPromptStorePort(
  replacement: ((tenantId: string) => PromptStore) | undefined,
): void {
  promptStoreFor = replacement ?? databasePromptStore;
}

async function databaseTenantIds(): Promise<string[]> {
  return (await GetModel(TenantModel).getAll()).map((tenant) => tenant._id);
}

let listTenantIds: () => Promise<string[]> = databaseTenantIds;

/** Every workspace of the DMS, whose saved prompts the scheduler and the erasure walk. */
export function allTenantIds(): Promise<string[]> {
  return listTenantIds();
}

/** Replaces the workspace listing with `replacement`, or restores the database's with `undefined`; for tests. */
export function setTenantIdsPort(
  replacement: (() => Promise<string[]>) | undefined,
): void {
  listTenantIds = replacement ?? databaseTenantIds;
}

/** The scheduler's lease, in the core schema. */
export function coreLeaseStore(): LeaseStore {
  const model = (): PromptSchedulerLeaseModel =>
    GetModel(PromptSchedulerLeaseModel);
  return {
    read: async () => {
      const row = await model().get(SCHEDULER_LEASE_ID);
      return row === undefined
        ? undefined
        : {
            revision: row.revision,
            holder: row.holder ?? null,
            expiresAt: row.expiresAt,
          };
    },
    create: async (record) => {
      try {
        await model().insert({ _id: SCHEDULER_LEASE_ID, ...record });
        return true;
      } catch (error) {
        if ((await model().get(SCHEDULER_LEASE_ID)) !== undefined) return false;
        throw error;
      }
    },
    swap: (expected, patch) =>
      model().swap(SCHEDULER_LEASE_ID, expected, patch),
  };
}

/** A fresh revision token, never used before for any row. */
export function freshRevision(): string {
  return randomUUID();
}
