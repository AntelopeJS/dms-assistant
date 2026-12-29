#!/usr/bin/env node
/**
 * Runs the chat-ownership check: every message type the chat socket accepts,
 * sent by one person on another person's conversation, against the real
 * sidecar. Prints nothing when it passes. Exits 0 when every rule holds and
 * every recorded defect still fails, 1 when one changed, 2 when it could not run.
 *
 * @packageDocumentation
 */
import { runFormalSpec } from "../../formal-vitest.mjs";

runFormalSpec("tests/formal/chat-ownership.test.ts");
