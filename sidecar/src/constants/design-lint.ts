import {
  TYPECHECK_MAX_BUFFER_BYTES,
  TYPECHECK_MAX_SUMMARY_LINES,
  TYPECHECK_TIMEOUT_MS,
} from "./typecheck.js";

export const DESIGN_LINT_SCRIPT = "lint:design";
export const DESIGN_LINT_COMMAND = "pnpm";
export const DESIGN_LINT_ARGS: readonly string[] = [
  "run",
  "--silent",
  DESIGN_LINT_SCRIPT,
];
export const DESIGN_LINT_PACKAGE_FILENAME = "package.json";
export const DESIGN_LINT_TIMEOUT_MS = TYPECHECK_TIMEOUT_MS;
export const DESIGN_LINT_MAX_BUFFER_BYTES = TYPECHECK_MAX_BUFFER_BYTES;
export const DESIGN_LINT_MAX_FINDINGS = TYPECHECK_MAX_SUMMARY_LINES;

/** A finding line of ESLint's default (stylish) formatter: `  92:11  error  message  rule`. */
export const DESIGN_LINT_FINDING_REGEX =
  /^\s+(\d+:\d+)\s+(error|warning)\s+(.+)$/;

export const DESIGN_LINT_LOG_PREFIX = "[design-lint]";
