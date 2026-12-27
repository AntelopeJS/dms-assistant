export const DESIGN_LINT_SCRIPT = "lint:design";
export const DESIGN_LINT_COMMAND = "pnpm";
export const DESIGN_LINT_ARGS: readonly string[] = [
  "run",
  "--silent",
  DESIGN_LINT_SCRIPT,
];
export const DESIGN_LINT_PACKAGE_FILENAME = "package.json";

/** A finding line of ESLint's default (stylish) formatter: `  92:11  error  message  rule`. */
export const DESIGN_LINT_FINDING_REGEX =
  /^\s+(\d+:\d+)\s+(error|warning)\s+(.+)$/;

export const DESIGN_LINT_LOG_PREFIX = "[design-lint]";
