import { afterEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { z } from "zod";

import { createCollector, type WireCollector } from "../helpers/ws-harness.js";

const WAIT_MS = 2_000;

interface Pair {
  server: WebSocket;
  frames: WireCollector;
}

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function connect(): Promise<Pair> {
  const wss = new WebSocketServer({ port: 0 });
  closers.push(() => new Promise<void>((done) => wss.close(() => done())));
  await new Promise<void>((done) => wss.once("listening", done));
  const { port } = z.object({ port: z.number() }).parse(wss.address());
  const accepted = new Promise<WebSocket>((done) =>
    wss.once("connection", done),
  );
  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  closers.push(async () => client.terminate());
  const frames = createCollector(client, WAIT_MS);
  await new Promise<void>((done) => client.once("open", () => done()));
  return { server: await accepted, frames };
}

async function received(frames: WireCollector, count: number): Promise<void> {
  while (frames.events.length < count) {
    await new Promise((done) => setTimeout(done, 5));
  }
}

describe("createCollector next", () => {
  it("fails when next answers an echo barrier with an echo_reply received before the wait", async () => {
    const { server, frames } = await connect();
    server.send(JSON.stringify({ type: "echo_reply", payload: "stale" }));
    await received(frames, 1);

    const reply = frames.next((msg) => msg.type === "echo_reply");
    server.send(JSON.stringify({ type: "echo_reply", payload: "fresh" }));

    await expect(reply).resolves.toMatchObject({ payload: "fresh" });
  });

  it("fails when next stops answering with a past event that is not an echo_reply", async () => {
    const { server, frames } = await connect();
    server.send(JSON.stringify({ type: "run_done" }));
    await received(frames, 1);

    await expect(
      frames.next((msg) => msg.type === "run_done"),
    ).resolves.toMatchObject({ type: "run_done" });
  });
});
