/**
 * Normalize a route for comparison: drop any query/hash, collapse leading and
 * trailing slashes to a single leading slash. Registry paths are stored as
 * `/modules/demo/pages/contact` (leading slash, no trailing), so this lets a
 * loosely-typed agent path match the canonical form.
 */
export function normalizeRoute(path: string): string {
  const pathOnly = path.split(/[?#]/, 1)[0] ?? path;
  const trimmed = pathOnly.replace(/^\/+|\/+$/g, "");
  return `/${trimmed}`;
}

/** Whether the page registered at `route` serves `path`; a `:id` segment takes any value. */
export function servesRoute(route: string, path: string): boolean {
  const segments = normalizeRoute(route).split("/");
  const targets = normalizeRoute(path).split("/");
  return (
    segments.length === targets.length &&
    segments.every(
      (segment, index) => segment === targets[index] || segment.startsWith(":"),
    )
  );
}

export function isKnownRoute(path: string, knownRoutes: string[]): boolean {
  return knownRoutes.some((route) => servesRoute(route, path));
}
