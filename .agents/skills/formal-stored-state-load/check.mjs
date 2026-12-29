#!/usr/bin/env node
/**
 * Runs the stored-state-load check: state.json and change-sets.json made of
 * valid and malformed entries in any mix, loaded and written by the real
 * stores. Prints nothing when it passes. Exits 1 when a property fails, 2 when
 * it could not run.
 *
 * @packageDocumentation
 */
import { runFormalSpec } from "../../formal-vitest.mjs";

runFormalSpec("tests/formal/stored-state-load.test.ts");
