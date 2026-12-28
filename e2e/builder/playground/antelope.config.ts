import { defineConfig } from "@antelopejs/interface-core/config";

const apiPort = process.env.PORT ?? "5010";
const dmsClientUrl = process.env.DMS_CLIENT_BASE_URL;

/**
 * `VERIFY_BUILDER_API` is `on` (the default, so a started build serves the
 * builder), `off`, or `follow-dev` for the module's own default.
 */
function builderApi(): { enabled: boolean } | undefined {
  const mode = process.env.VERIFY_BUILDER_API ?? "on";
  if (mode === "follow-dev") return undefined;
  return { enabled: mode !== "off" };
}

/**
 * The folder the builder edits: the playground itself, or the path
 * `VERIFY_BUILDER_PROJECT_ROOT` names (resolved by `@antelopejs/dms` against
 * the process working directory when relative).
 */
function projectRoot(): string {
  return process.env.VERIFY_BUILDER_PROJECT_ROOT ?? __dirname;
}

/**
 * The repository's playground with the ports, origins, secrets and mail
 * the e2e kit sets for a run, the module under verification built from the
 * checkout, and a fixture module (`playground`) that forwards trusted calls to
 * the builder's interface.
 */
export default defineConfig({
  name: "dms-assistant-builder-e2e",
  modules: {
    playground: {
      source: { type: "local", path: "." },
    },
    "dms-assistant": {
      source: { type: "local", path: "../../.." },
      config: { builder: { api: builderApi() } },
    },
    dms: {
      source: {
        type: "local",
        path: "node_modules/@antelopejs/dms",
      },
      config: {
        apiBaseUrl: "${@api.API_PUBLIC_BASE_URL}",
        clientBaseUrl: dmsClientUrl,
        homepage: "/shop/board",
        ai: { analyst: "data" },
        meta: { title: "DMS Builder", description: "Builder verification" },
        auth: {
          jwtSecret: process.env.DMS_JWT_SECRET ?? "dev",
          signInCountry: { database: false },
        },
        htmlRender: {
          serviceSecret: process.env.DMS_HTML_RENDER_SECRET ?? "dev",
          renderEndpoint: dmsClientUrl && `${dmsClientUrl}/api/html/render`,
        },
        frontend: { bootstrapSecret: process.env.DMS_BOOTSTRAP_SECRET },
        docsPreview: true,
        builder: { enabled: true, projectRoot: projectRoot() },
        mcp: { backendUrl: "${@api.API_LOCAL_BASE_URL}" },
      },
    },
    mongodb: {
      source: { type: "local", path: "node_modules/@antelopejs/mongodb" },
      config: {
        url: process.env.MONGO_URL ?? "mongodb://localhost:27017",
        database: process.env.MONGO_DATABASE ?? "verify_dms_builder",
      },
      importOverrides: [],
      disabledExports: [],
    },
    "event-store-database": {
      source: {
        type: "local",
        path: "node_modules/@antelopejs/event-store-database",
      },
    },
    "auth-jwt": {
      source: {
        type: "package",
        package: "@antelopejs/auth-jwt",
        version: "~1.4.0",
      },
      config: { secret: process.env.AUTH_JWT_SECRET ?? "dev" },
    },
    api: {
      source: { type: "local", path: "node_modules/@antelopejs/api" },
      config: {
        servers: [{ protocol: "http", port: apiPort }],
        publicBaseUrl: dmsClientUrl,
        cors: { allowedOrigins: [dmsClientUrl ?? "http://localhost:3001"] },
      },
    },
    "file-storage-local": {
      source: {
        type: "package",
        package: "@antelopejs/file-storage-local",
        version: "~0.4.0",
      },
      config: {
        storagePath: ".antelope/file-storage",
        baseUrl: `http://127.0.0.1:${apiPort}`,
        defaultVisibility: "private",
      },
    },
    nodemailer: {
      source: {
        type: "package",
        package: "@antelopejs/nodemailer",
        version: ">=0.0.13 <1.0.0",
      },
      config: {
        host: "127.0.0.1",
        port: Number(process.env.DMS_SMTP_PORT ?? "9"),
        defaults: { from: "dms@example.com" },
      },
    },
  },
});
