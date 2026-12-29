#!/usr/bin/env node
/**
 * Runs the agent-file-access check: every Claude, Codex and ACP tool call, mode and path the sidecar sees
 * against the real permission code. Prints
 * nothing when it passes. Exits 0 when every rule holds and every recorded defect still breaks,
 * 1 when one changed, 2 when it could not run.
 *
 * @packageDocumentation
 */
import { runFormalSpec } from "../../formal-vitest.mjs";

runFormalSpec("tests/formal/agent-file-access.test.ts");
