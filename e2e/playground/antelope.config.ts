import { defineConfig } from "@antelopejs/interface-core/config";

const preferredApiPort = process.env.PORT ?? "5010";
const dmsClientUrl = process.env.DMS_CLIENT_BASE_URL;
const checkout = process.env.DMS_MODULE_ROOT;

/**
 * The repository's playground with the ports, origins, secrets and mail
 * the e2e kit sets for a run, a fixture module (`app`) and the module under
 * verification built from the checkout.
 */
export default defineConfig({
  name: "dms-assistant-e2e",
  logging: { channelFilter: { "*": "info" } },
  modules: {
    app: {
      source: { type: "local", path: checkout === undefined ? "." : `${checkout}/e2e/playground`, watchDir: ["src"] },
    },
    "dms-assistant": {
      source: { type: "local", path: checkout ?? "../../", watchDir: ["src"] },
      config: { backendUrl: "${@api.API_LOCAL_BASE_URL}" },
    },
    dms: {
      source: { type: "local", path: "node_modules/@antelopejs/dms" },
      config: {
        homepage: "/home",
        ai: { analyst: "data" },
        meta: { title: "AntelopeJS AI", description: "AI verification" },
        auth: {
          jwtSecret: process.env.DMS_JWT_SECRET ?? "dev",
          signInCountry: { database: false },
        },
        htmlRender: {
          serviceSecret: process.env.DMS_HTML_RENDER_SECRET ?? "dev",
          renderEndpoint: dmsClientUrl && `${dmsClientUrl}/api/html/render`,
        },
        apiBaseUrl: "${@api.API_PUBLIC_BASE_URL}",
        clientBaseUrl: dmsClientUrl,
        frontend: { bootstrapSecret: process.env.DMS_BOOTSTRAP_SECRET },
        docsPreview: true,
      },
    },
    mongodb: {
      source: { type: "local", path: "node_modules/@antelopejs/mongodb" },
      config: {
        url: process.env.MONGO_URL ?? "mongodb://localhost:27017",
        database: process.env.MONGO_DATABASE ?? "verify_dms_assistant",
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
    "file-storage-local": {
      source: {
        type: "package",
        package: "@antelopejs/file-storage-local",
        version: "~0.4.0",
      },
      config: {
        storagePath: ".antelope/file-storage",
        baseUrl: "${@api.API_PUBLIC_BASE_URL}",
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
    api: {
      source: { type: "local", path: "node_modules/@antelopejs/api" },
      config: {
        servers: [{ protocol: "http", port: preferredApiPort }],
        publicBaseUrl: process.env.DMS_CLIENT_BASE_URL,
        cors: {
          allowedOrigins: [process.env.DMS_CLIENT_BASE_URL ?? "http://localhost:3001"],
        },
      },
    },
  },
});
