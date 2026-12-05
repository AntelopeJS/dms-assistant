#!/usr/bin/env node
import { LIST_SEPARATOR, SIGNED_OUT_ENV } from "../src/constants.mjs";
import { runAgent } from "../src/server.mjs";
import { loadTranscript } from "../src/transcript.mjs";

const agent = process.argv[2] ?? "";
const signedOut = (process.env[SIGNED_OUT_ENV] ?? "").split(LIST_SEPARATOR);

runAgent({
  transcript: loadTranscript(agent),
  isSignedOut: signedOut.includes(agent),
  stdin: process.stdin,
  stdout: process.stdout,
});
