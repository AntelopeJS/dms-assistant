import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  AGENT_REQUEST_PREFIX,
  AUTH_REQUIRED_CODE,
  CANCELLED_STOP_REASON,
  COMPACT_ENABLED,
  COMPACT_ENV,
  HISTORY_REPLAY_TEXT,
  LATE_PING_ID,
  LATE_PING_METHOD,
  LATE_UPDATE_DELAY_MS,
  LATE_UPDATE_ENV,
  LOAD_REFUSED_ENV,
  METHOD_NOT_FOUND_CODE,
  SELECTED_OUTCOME,
  SESSION_ID_PREFIX,
  STOP_REASON_ENV,
} from "./constants.mjs";
import { createTransport } from "./frames.mjs";
import { callMcpTool, McpServerSchema } from "./mcp.mjs";
import { turnFor, withCwd } from "./transcript.mjs";

/**
 * @typedef {import("./frames.mjs").Frame} Frame
 * @typedef {import("./frames.mjs").Transport} Transport
 * @typedef {import("./transcript.mjs").Transcript} Transcript
 * @typedef {import("./transcript.mjs").Step} Step
 * @typedef {import("./mcp.mjs").McpServer} McpServer
 *
 * @typedef {object} Session
 * @property {string} cwd
 * @property {boolean} isCancelled
 * @property {readonly McpServer[]} mcpServers
 *
 * @typedef {object} State
 * @property {Transcript} transcript
 * @property {boolean} isSignedOut
 * @property {Transport} transport
 * @property {Map<string, Session>} sessions
 * @property {Map<number | string, (result: unknown) => void>} waiting
 * @property {number} nextSession
 * @property {number} nextRequest
 */

const OpenParamsSchema = z.looseObject({
  sessionId: z.string().optional(),
  cwd: z.string(),
  mcpServers: z.array(McpServerSchema).default([]),
});

const SessionParamsSchema = z.looseObject({ sessionId: z.string() });

const PromptParamsSchema = z.looseObject({
  sessionId: z.string(),
  prompt: z.array(
    z.looseObject({ type: z.string(), text: z.string().optional() }),
  ),
});

const PermissionAnswerSchema = z.looseObject({
  outcome: z.looseObject({
    outcome: z.string(),
    optionId: z.string().optional(),
  }),
});

/**
 * @param {State} state
 * @param {number | string} id
 * @param {unknown} result
 */
function reply(state, id, result) {
  state.transport.send({ id, result });
}

/**
 * @param {State} state
 * @param {string} sessionId
 * @param {Record<string, unknown>} update
 */
function notify(state, sessionId, update) {
  state.transport.send({
    method: "session/update",
    params: { sessionId, update },
  });
}

/**
 * @param {Session} session
 * @param {{ path: string, content: string }} change
 */
function writeChange(session, change) {
  const target = path.resolve(session.cwd, change.path);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, change.content);
}

/**
 * Asks the client for permission and resolves with its answer.
 *
 * @param {State} state
 * @param {string} sessionId
 * @param {NonNullable<Step["permission"]>} permission
 */
function askPermission(state, sessionId, permission) {
  const id = `${AGENT_REQUEST_PREFIX}${state.nextRequest++}`;
  state.transport.send({
    id,
    method: "session/request_permission",
    params: {
      sessionId,
      toolCall: permission.toolCall,
      options: permission.options,
    },
  });
  return new Promise((resolve) => state.waiting.set(id, resolve));
}

/**
 * Plays a permission step: the request, then the steps of the branch the
 * answer picks. Resolves false when the client cancelled instead of answering.
 *
 * @param {State} state
 * @param {string} sessionId
 * @param {NonNullable<Step["permission"]>} permission
 * @returns {Promise<boolean>}
 */
async function playPermission(state, sessionId, permission) {
  const answer = PermissionAnswerSchema.parse(
    await askPermission(state, sessionId, permission),
  );
  if (answer.outcome.outcome !== SELECTED_OUTCOME) return false;
  const chosen = permission.options.find(
    (option) => option.optionId === answer.outcome.optionId,
  );
  const isAllowed = chosen?.kind.startsWith("allow") === true;
  return playSteps(
    state,
    sessionId,
    isAllowed ? permission.allowed : permission.refused,
  );
}

/**
 * @param {State} state
 * @param {string} sessionId
 * @param {Session} session
 * @param {NonNullable<Step["mcpCall"]>} call
 */
async function playMcpCall(state, sessionId, session, call) {
  const outcome = await callMcpTool(
    session.mcpServers,
    call.server,
    call.tool,
    call.arguments,
  );
  notify(state, sessionId, {
    sessionUpdate: "tool_call_update",
    toolCallId: call.toolCallId,
    status: outcome.isError ? "failed" : "completed",
    content: [
      { type: "content", content: { type: "text", text: outcome.text } },
    ],
  });
}

/**
 * Plays the steps of a turn in order. Resolves false when the turn was
 * cancelled before its last step.
 *
 * @param {State} state
 * @param {string} sessionId
 * @param {Step[]} steps
 * @returns {Promise<boolean>}
 */
async function playSteps(state, sessionId, steps) {
  const session = state.sessions.get(sessionId);
  if (session === undefined) return false;
  for (const recorded of steps) {
    const step = withCwd(recorded, session.cwd);
    if (step.update !== undefined) notify(state, sessionId, step.update);
    if (step.write !== undefined) writeChange(session, step.write);
    if (step.mcpCall !== undefined) {
      await playMcpCall(state, sessionId, session, step.mcpCall);
    }
    if (step.permission !== undefined) {
      if (!(await playPermission(state, sessionId, step.permission))) {
        return false;
      }
    }
    if (session.isCancelled) return false;
  }
  return true;
}

/**
 * What the prompt answers: the recorded result, with the stop reason the
 * environment asks for in its place.
 *
 * @param {{ result: Record<string, unknown> }} turn
 */
function resultOf(turn) {
  const stopReason = process.env[STOP_REASON_ENV];
  return stopReason === undefined
    ? turn.result
    : { ...turn.result, stopReason };
}

function cancelledResult() {
  return { stopReason: CANCELLED_STOP_REASON };
}

/**
 * An update the agent sends after the prompt's answer, in a frame of its own,
 * then a request of its own: the client's answer to that request says it has
 * handled the update.
 *
 * @param {State} state
 * @param {string} sessionId
 * @param {string} text
 */
function sendLateUpdate(state, sessionId, text) {
  setTimeout(() => {
    notify(state, sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    });
    state.transport.send({
      id: LATE_PING_ID,
      method: LATE_PING_METHOD,
      params: {},
    });
  }, LATE_UPDATE_DELAY_MS);
}

/**
 * @param {State} state
 * @param {Frame & { id: number | string }} frame
 */
async function prompt(state, frame) {
  const params = PromptParamsSchema.parse(frame.params);
  const session = state.sessions.get(params.sessionId);
  if (session === undefined) return;
  session.isCancelled = false;
  const text = params.prompt.map((block) => block.text ?? "").join("\n");
  const turn = turnFor(state.transcript, text);
  const isDone = await playSteps(state, params.sessionId, turn.steps);
  if (process.env[COMPACT_ENV] === COMPACT_ENABLED) {
    notify(state, params.sessionId, {
      sessionUpdate: "compaction_update",
      status: "completed",
    });
  }
  reply(state, frame.id, isDone ? resultOf(turn) : cancelledResult());
  const lateText = process.env[LATE_UPDATE_ENV];
  if (lateText !== undefined) sendLateUpdate(state, params.sessionId, lateText);
}

/**
 * Opens a session at the project root the client names, or refuses it as an
 * agent with no sign-in does.
 *
 * @param {State} state
 * @param {Frame & { id: number | string }} frame
 * @param {boolean} [isRefused]
 * @returns {{ sessionId: string | undefined, session: Session } | undefined}
 */
function open(state, frame, isRefused = state.isSignedOut) {
  if (isRefused) {
    state.transport.send({
      id: frame.id,
      error: {
        code: AUTH_REQUIRED_CODE,
        message: state.transcript.signedOutMessage,
      },
    });
    return undefined;
  }
  const params = OpenParamsSchema.parse(frame.params);
  return {
    sessionId: params.sessionId,
    session: {
      cwd: params.cwd,
      isCancelled: false,
      mcpServers: params.mcpServers,
    },
  };
}

/**
 * @param {State} state
 * @param {Frame & { id: number | string }} frame
 */
function newSession(state, frame) {
  const opened = open(state, frame);
  if (opened === undefined) return;
  const sessionId = `${SESSION_ID_PREFIX}${state.nextSession++}`;
  state.sessions.set(sessionId, opened.session);
  reply(state, frame.id, { sessionId, ...state.transcript.sessionNew });
}

/**
 * A load replays the session's history before it answers, which the client
 * must not show as part of the turn. Refused for the sign-in alone when the
 * environment asks for it, as Gemini CLI does on an API key it only reads for
 * a new session.
 *
 * @param {State} state
 * @param {Frame & { id: number | string }} frame
 */
function loadSession(state, frame) {
  const isRefused = process.env[LOAD_REFUSED_ENV] !== undefined;
  const opened = open(state, frame, state.isSignedOut || isRefused);
  if (opened?.sessionId === undefined) return;
  state.sessions.set(opened.sessionId, opened.session);
  notify(state, opened.sessionId, {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: HISTORY_REPLAY_TEXT },
  });
  reply(state, frame.id, state.transcript.sessionNew);
}

/**
 * @param {State} state
 * @param {Frame & { id: number | string }} frame
 */
function resumeSession(state, frame) {
  const opened = open(state, frame);
  if (opened?.sessionId === undefined) return;
  state.sessions.set(opened.sessionId, opened.session);
  reply(state, frame.id, state.transcript.sessionNew);
}

/**
 * @param {State} state
 * @param {Frame & { id: number | string }} frame
 */
function closeSession(state, frame) {
  state.sessions.delete(SessionParamsSchema.parse(frame.params).sessionId);
  reply(state, frame.id, {});
}

/** @type {Map<string, (state: State, frame: Frame & { id: number | string }) => void | Promise<void>>} */
const REQUEST_HANDLERS = new Map([
  [
    "initialize",
    (state, frame) => reply(state, frame.id, state.transcript.initialize),
  ],
  ["session/new", newSession],
  ["session/load", loadSession],
  ["session/resume", resumeSession],
  ["session/close", closeSession],
  ["session/prompt", prompt],
]);

/**
 * @param {State} state
 * @param {Frame & { id: number | string, method: string }} frame
 */
async function handleRequest(state, frame) {
  const handler = REQUEST_HANDLERS.get(frame.method);
  if (handler === undefined) {
    state.transport.send({
      id: frame.id,
      error: {
        code: METHOD_NOT_FOUND_CODE,
        message: `unsupported ${frame.method}`,
      },
    });
    return;
  }
  await handler(state, frame);
}

/**
 * @param {State} state
 * @param {Frame} frame
 */
function handleNotification(state, frame) {
  if (frame.method !== "session/cancel") return;
  const { sessionId } = SessionParamsSchema.parse(frame.params);
  const session = state.sessions.get(sessionId);
  if (session !== undefined) session.isCancelled = true;
}

/**
 * @param {State} state
 * @param {Frame} frame
 */
function handleFrame(state, frame) {
  if (frame.method === undefined) {
    if (frame.id === undefined) return;
    state.waiting.get(frame.id)?.(frame.result);
    state.waiting.delete(frame.id);
    return;
  }
  if (frame.id === undefined) {
    handleNotification(state, frame);
    return;
  }
  void handleRequest(state, { ...frame, id: frame.id, method: frame.method });
}

/**
 * Speaks ACP on the given streams and replays the agent's transcript: the
 * frames of a turn in order, the file writes it records performed under the
 * session's project root, and a permission request answered before the steps
 * that follow it. A write behind a refused request is not performed.
 *
 * @param {object} options
 * @param {Transcript} options.transcript
 * @param {boolean} options.isSignedOut
 * @param {import("node:stream").Readable} options.stdin
 * @param {import("node:stream").Writable} options.stdout
 */
export function runAgent({ transcript, isSignedOut, stdin, stdout }) {
  const transport = createTransport(stdin, stdout);
  /** @type {State} */
  const state = {
    transcript,
    isSignedOut,
    transport,
    sessions: new Map(),
    waiting: new Map(),
    nextSession: 1,
    nextRequest: 1,
  };
  transport.onFrame((frame) => handleFrame(state, frame));
}
