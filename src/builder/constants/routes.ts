/**
 * Fixed rather than configurable: the DMS New mockup page of `@antelopejs/dms`
 * addresses these routes by this path, so a per-app prefix would break it.
 */
export const DEFAULT_ROUTE_PREFIX = "/api/builder";

export const ROUTES = {
  databaseConnections: "/database/connections",
  databaseConnectionsRepair: "/database/connections/repair",
  databaseConnectionsCheck: "/database/connections/check",
  databaseAnalyse: "/database/analyse",
  databaseAnalysis: "/database/analysis",
  databaseMap: "/database/map",
  databaseMapping: "/database/mapping",
  databaseProject: "/database/project",
  databaseConnection: "/database/connection",
  databaseConnectionRemove: "/database/connection/remove",
  databaseConnectionUrl: "/database/connection/url",
  databaseReload: "/database/reload",
} as const;
