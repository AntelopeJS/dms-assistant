import { appendFileSync } from "node:fs";
import { z } from "zod";
import { JSONRPC_VERSION, LINE_SEPARATOR, TRACE_ENV } from "./constants.mjs";

export const FrameSchema = z.looseObject({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  result: z.unknown().optional(),
});

/** @typedef {z.infer<typeof FrameSchema>} Frame */

/**
 * Appends one frame to the trace file the environment names, if any.
 *
 * @param {"in" | "out"} dir
 * @param {Record<string, unknown>} frame
 */
function trace(dir, frame) {
  const file = process.env[TRACE_ENV];
  if (file === undefined) return;
  appendFileSync(file, `${JSON.stringify({ dir, frame })}${LINE_SEPARATOR}`);
}

/**
 * @typedef {object} Transport
 * @property {(payload: Record<string, unknown>) => void} send
 * @property {(handler: (frame: Frame) => void) => void} onFrame
 */

/**
 * @param {import("node:stream").Readable} stdin
 * @param {import("node:stream").Writable} stdout
 * @returns {Transport}
 */
export function createTransport(stdin, stdout) {
  let buffer = "";
  return {
    send(payload) {
      trace("out", payload);
      stdout.write(
        `${JSON.stringify({ jsonrpc: JSONRPC_VERSION, ...payload })}${LINE_SEPARATOR}`,
      );
    },
    onFrame(handler) {
      stdin.setEncoding("utf8");
      stdin.on("data", (/** @type {string} */ chunk) => {
        buffer += chunk;
        const lines = buffer.split(LINE_SEPARATOR);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line.trim() === "") continue;
          const frame = FrameSchema.parse(JSON.parse(line));
          trace("in", frame);
          handler(frame);
        }
      });
    },
  };
}
