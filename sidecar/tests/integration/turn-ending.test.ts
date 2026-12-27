import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { z } from "zod";
import {
  createCollector,
  developmentOwner,
  interruptTurn,
  isTerminal,
  openChat,
  requireValue,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  type WireCollector,
  type WireMessage,
  type WsHarness,
} from "../helpers/ws-harness.js";

const SCRIPTS = resolve(import.meta.dirname, "../fixtures/mock-claude/scripts");
const CONVERSATION_ID = "conv-ending";
const WAIT_TIMEOUT_MS = 15_000;
const TEST_TIMEOUT_MS = 45_000;
/** Longer than the safety net takes to start an auto-fix turn. */
const NO_TURN_FOLLOWS_MS = 4_000;
const TYPE_ERROR = "broken.ts(1,1): error TS2322: no";

const SCRIPT = z.array(z.looseObject({ type: z.string() }));

interface TurnEnding {
  /** The turn ends on an API error. */
  fails?: boolean;
  /** The turn runs a command that asks first. */
  asks?: boolean;
}

let harness: WsHarness | undefined;
let client: WebSocket | undefined;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function script(name: string) {
  return SCRIPT.parse(JSON.parse(await readFile(join(SCRIPTS, name), "utf8")));
}

/** Every turn edits `broken.ts`, then ends as `ending` says. */
async function playEdits(target: WsHarness, ending: TurnEnding): Promise<void> {
  const edit = await script("edit-file.json");
  const asking = (await script("permission-required.json")).slice(2, 4);
  const failure = (await script("api-error.json")).slice(2);
  const steps = [
    ...edit.slice(0, -1),
    ...(ending.asks === true ? asking : []),
    ...(ending.fails === true ? failure : edit.slice(-1)),
  ];
  const file = JSON.stringify(join(target.projectRoot, "broken.ts"));
  const path = join(target.tmpDir, "script.json");
  await writeFile(
    path,
    JSON.stringify(steps).replaceAll('"/mock/src/pages/home.vue"', file),
  );
  process.env.MOCK_CLAUDE_SCRIPT = path;
}

/** A `tsc` that finds the type error of a broken project, or none. */
async function installCompiler(root: string, isBroken: boolean): Promise<void> {
  const bin = join(root, "node_modules", ".bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(root, "package.json"), '{"name":"p","private":true}');
  await writeFile(join(root, "tsconfig.json"), "{}");
  await writeFile(join(root, "broken.ts"), "export {};\n");
  const [sh, cmd] = isBroken
    ? [`echo "${TYPE_ERROR}"; exit 2`, `echo ${TYPE_ERROR}& exit /b 2`]
    : ["exit 0", "exit /b 0"];
  await writeFile(join(bin, "tsc"), `#!/bin/sh\n${sh}\n`);
  await chmod(join(bin, "tsc"), 0o755);
  await writeFile(join(bin, "tsc.cmd"), `@${cmd}\r\n`);
}

async function open(isBroken: boolean, ending: TurnEnding = {}) {
  process.env.MOCK_CLAUDE = "1";
  harness = await startWsHarness({
    provider: "claude",
    withProject: true,
    settings: {
      generationMode: "vibe",
      defaultModes: { claude: "acceptEdits", codex: "normal", acp: "normal" },
    },
  });
  await installCompiler(harness.projectRoot, isBroken);
  await playEdits(harness, ending);
  client = await openChat(harness.port);
  const frames = createCollector(client, WAIT_TIMEOUT_MS);
  sendWire(client, { type: "actor", ...developmentOwner("u1", "Camille") });
  sendHello(client, CONVERSATION_ID);
  return { harness, client, frames };
}

/** The `count`th frame `matches` takes. */
function nth(
  frames: WireCollector,
  matches: (msg: WireMessage) => boolean,
  count: number,
): Promise<WireMessage> {
  return frames.next(
    (msg) => matches(msg) && frames.events.filter(matches).length >= count,
  );
}

const endedTurns = (frames: WireCollector) =>
  frames.events.filter(isTerminal).length;

const isFailure = (msg: WireMessage) => msg.type === "run_error";
const isPrompt = (msg: WireMessage) => msg.type === "permission_request";

describe("a turn that is ending", () => {
  afterEach(async () => {
    client?.close();
    client = undefined;
    await harness?.close();
    harness = undefined;
    delete process.env.MOCK_CLAUDE;
    delete process.env.MOCK_CLAUDE_SCRIPT;
  });

  it(
    "runs a retry pressed as soon as the turn failed (fails a retry dropped while the failed turn records its change set)",
    async () => {
      const { client: chat, frames } = await open(false, { fails: true });
      sendUserMessage(chat, CONVERSATION_ID, "do it");
      await nth(frames, isFailure, 1);
      sendWire(chat, { type: "retry_turn", conversationId: CONVERSATION_ID });
      const retried = await nth(frames, isFailure, 2);
      expect(retried.type).toBe("run_error");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "runs a message sent as the turn ends without showing it to its sender again (fails an echo of every queued message)",
    async () => {
      const { client: chat, frames } = await open(false);
      sendUserMessage(chat, CONVERSATION_ID, "first");
      await nth(frames, isTerminal, 1);
      sendUserMessage(chat, CONVERSATION_ID, "second");
      await nth(frames, isTerminal, 2);
      const echoes = frames.events.filter(
        (msg) => msg.type === "user_message_echo",
      );
      expect(echoes).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "starts no auto-fix after Stop (fails a Stop that ends the running turn alone)",
    async () => {
      const { client: chat, frames } = await open(true, { asks: true });
      sendUserMessage(chat, CONVERSATION_ID, "do it");
      await nth(frames, isPrompt, 1);
      interruptTurn(chat, CONVERSATION_ID);
      await nth(frames, isTerminal, 1);
      await pause(NO_TURN_FOLLOWS_MS);
      expect(endedTurns(frames)).toBe(1);
      expect(frames.events.filter(isPrompt)).toHaveLength(1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "marks the change set of the last auto-fix as failed when the build stays broken (fails a last pass nobody typechecks)",
    async () => {
      const { client: chat, frames, harness: running } = await open(true);
      const { runner, turns } = requireValue(running.bridge.services);
      const start = runner.start.bind(runner);
      let edits = 0;
      runner.start = async function* (message, context) {
        await turns.get(context.conversationId)?.checkpoint.ready();
        edits += 1;
        const file = join(running.projectRoot, "broken.ts");
        await writeFile(file, `export const edit = ${edits};\n`);
        yield* start(message, context);
      };
      sendUserMessage(chat, CONVERSATION_ID, "do it");
      const last = await frames.next(
        ({ changeSet }) =>
          changeSet?.number === 3 && changeSet.typecheck !== "skipped",
      );
      expect(last.changeSet?.typecheck).toBe("failed");
    },
    TEST_TIMEOUT_MS,
  );
});
