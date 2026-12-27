import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore, type Store } from "../../src/state/store.js";
import type { StoredState } from "../../src/state/types.js";

function change(name: string): StoredState {
  return {
    conversations: { [name]: { messages: [], createdAtMs: 1, updatedAtMs: 1 } },
  };
}

describe("how often the store writes its file", () => {
  let dir: string;
  let store: Store;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "dms-assistant-pace-"));
    store = createStore({ filePath: join(dir, "state.json") });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  });

  afterEach(async () => {
    await store.flush();
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  });

  const isWriteWaiting = (): boolean => vi.getTimerCount() > 0;

  async function saveTaking(writeMs: number): Promise<void> {
    store.write(change("first"));
    vi.advanceTimersByTime(500);
    vi.advanceTimersByTime(writeMs);
    await store.flush();
  }

  it("saves a change half a second later, and keeps that pace while writes are quick", async () => {
    await saveTaking(5);
    store.write(change("second"));
    vi.advanceTimersByTime(499);
    expect(isWriteWaiting()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isWriteWaiting()).toBe(false);
  });

  it("saves while changes keep coming (fails when each change postpones the write)", () => {
    for (let count = 0; count < 5; count += 1) {
      store.write(change(`change-${count}`));
      vi.advanceTimersByTime(100);
    }
    expect(isWriteWaiting()).toBe(false);
  });

  it("waits 20 times as long as the last write took (fails when a large store is written every half second)", async () => {
    await saveTaking(200);
    store.write(change("second"));
    vi.advanceTimersByTime(3_999);
    expect(isWriteWaiting()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isWriteWaiting()).toBe(false);
  });

  it("saves a lone change half a second later once the store has rested (fails when the wait counts from the change, so a delete stays unsaved for seconds)", async () => {
    await saveTaking(200);
    vi.advanceTimersByTime(60_000);
    store.write(change("second"));
    vi.advanceTimersByTime(500);
    expect(isWriteWaiting()).toBe(false);
  });

  it("saves a change within 10 seconds however slow the disk is (fails when one stalled write delays the next by minutes)", async () => {
    await saveTaking(30_000);
    store.write(change("second"));
    vi.advanceTimersByTime(10_000);
    expect(isWriteWaiting()).toBe(false);
  });

  it("writes the last change at once when flushed (fails when a shutdown loses what still waits)", async () => {
    await saveTaking(200);
    store.write(change("second"));
    store.write(change("third"));
    await store.flush();
    expect(JSON.parse(await readFile(join(dir, "state.json"), "utf8"))).toEqual(
      change("third"),
    );
  });
});
