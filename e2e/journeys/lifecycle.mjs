import { readFileSync, rmSync, statSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { connect } from "node:net";
import { guarded } from "../guard.mjs";
import { byRunner } from "../runner.mjs";
import { AI, OWNER_UI_HEADERS, ai, alive, check, freshSidecar, list, pageHas, pause, pick, raw, recordRaw, same, sidecarLock, sidecarPath, statusIs, stopBackend, text, until, withEnv } from "../ai.mjs";
import { logoutJourneys } from "./lifecycle/logout.mjs";
import { mcpJsonJourneys } from "./lifecycle/mcp-json.mjs";
import { settingsWithoutSidecar } from "./lifecycle/settings-page.mjs";

/** @typedef {import("../ai.mjs").Ctx} Ctx */

const READY = (/** @type {unknown} */ status) => text(status, "status") === "ready";

const IDLE_TIMEOUT_MS = 20_000;
const IDLE_MARGIN_MS = 5000;
const IDLE_EARLY_MS = 2000;

export const { journeys, integrationJourneys } = byRunner(
  guarded([
  {
    id: "the-status-reads-ready-and-names-the-sidecar",
    integration: true,
    title: "the status and its banner describe a ready assistant, the probe says the sidecar runs, and the health route answers without a session",
    entryPoint: "GET /ai/status, /ai/status/banner, /ai/sidecar-info, /ai/health",
    async run(/** @type {Ctx} */ ctx) {
      await freshSidecar(ctx);
      const lock = sidecarLock(ctx);
      const status = await ai(ctx, "status", "GET", "/status");
      const banner = await ai(ctx, "banner", "GET", "/status/banner");
      const info = await ai(ctx, "sidecar info", "GET", "/sidecar-info");
      const health = await raw(ctx, "health without a session", { path: `${AI}/health` });
      const sent = await raw(ctx, "the status with its headers", { path: `${AI}/status`, as: "admin", headers: OWNER_UI_HEADERS });
      await ctx.verify("a ready assistant", [
        same("the status", text(status.body, "status"), "ready"),
        same("the agent is Claude Code", text(status.body, "provider"), "claude"),
        same("the port is the sidecar's lock", pick(status.body, "port"), lock?.port),
        same("the process state", [pick(status.body, "isRunning"), pick(status.body, "hasGivenUp"), pick(status.body, "disabled")], [true, false, false]),
        same("nothing waits", [pick(status.body, "pendingApprovals"), pick(status.body, "workingConversations")], [0, 0]),
        same("the status says it is never cached", sent.headers["cache-control"], "no-store"),
        same("no banner when all is well", banner.status, 204),
        same("the probe", [pick(info.body, "isRunning"), pick(info.body, "hasGivenUp"), pick(info.body, "disabled")], [true, false, false]),
        same("the probe leaks neither the port nor a credential", Object.keys(info.body ?? {}).sort(), ["disabled", "hasGivenUp", "isRunning", "modes"]),
        same("the owner of a development backend runs both modes", pick(info.body, "modes"), ["builder", "analyst"]),
      ]);
      recordRaw(ctx, health, [same("health answers 200 with no session", health.status, 200), same("health body", health.json, { ok: true, module: "ai" })]);
    },
  },
  {
    id: "a-restart-gives-a-new-sidecar-and-keeps-what-you-set",
    integration: true,
    title: "Restart assistant stops the sidecar and starts another on a new port, and the settings and the transcripts stay",
    entryPoint: "POST /ai/sidecar/restart, the Settings banner button",
    async run(/** @type {Ctx} */ ctx) {
      await freshSidecar(ctx);
      const before = sidecarLock(ctx);
      await ai(ctx, "set Thinking to low", "PUT", "/settings", { body: { thinking: "low" } });
      const restart = await ai(ctx, "restart", "POST", "/sidecar/restart");
      const after = await until(() => {
        const lock = sidecarLock(ctx);
        return lock !== null && lock.pid !== before?.pid ? lock : null;
      });
      const ready = await statusIs(ctx, READY, 60_000);
      const settings = await ai(ctx, "settings", "GET", "/settings");
      await ctx.verify("a new sidecar", [
        same("the restart answers 2xx", restart.status !== null && restart.status < 300, true),
        check("a new process", after !== null && after !== undefined && after.pid !== before?.pid, `${before?.pid} -> ${after ? after.pid : "none"}`),
        check("the old process is gone", before !== null && !alive(before.pid), `pid ${before?.pid}`),
        same("the assistant is ready again", text(ready.status, "status"), "ready"),
        same("the status reports the new port", pick(ready.status, "port"), after ? after.port : null),
        same("Thinking is still low", text(settings.body, "thinking"), "low"),
      ]);
    },
  },
  {
    id: "a-sidecar-that-keeps-dying-gives-up-and-the-banner-offers-a-restart",
    title: "a sidecar killed again and again is restarted until the budget is spent, then the Settings banner says it is offline with Restart assistant, and the restart brings it back",
    entryPoint: "GET /ai/status/banner, the Settings banner, POST /ai/sidecar/restart",
    async run(/** @type {Ctx} */ ctx) {
      await freshSidecar(ctx);
      const first = sidecarLock(ctx);
      if (first === null) throw new Error("no sidecar runs: sidecar.lock is absent");
      process.kill(first.pid, "SIGKILL");
      const revived = await until(() => {
        const lock = sidecarLock(ctx);
        return lock && lock.pid !== first?.pid && alive(lock.pid) ? lock : null;
      }, { timeoutMs: 90_000, everyMs: 1000 });
      const readyAgain = await statusIs(ctx, READY, 90_000);
      await ctx.verify("one crash is absorbed", [
        check("a new sidecar came up by itself", Boolean(revived), `${first?.pid} -> ${revived ? revived.pid : "none"}`),
        same("the assistant is ready", text(readyAgain.status, "status"), "ready"),
      ]);
      let gaveUp = false;
      for (let attempt = 0; attempt < 8 && !gaveUp; attempt += 1) {
        const lock = sidecarLock(ctx);
        if (lock && alive(lock.pid)) process.kill(lock.pid, "SIGKILL");
        await pause(1500);
        const state = await ai(ctx, "has it given up", "GET", "/status");
        gaveUp = pick(state.body, "hasGivenUp") === true;
      }
      const offline = await ai(ctx, "status", "GET", "/status");
      const banner = await ai(ctx, "banner", "GET", "/status/banner");
      await ctx.verify("the budget is spent", [
        same("the status is offline", text(offline.body, "status"), "offline"),
        same("the backend says it gave up", pick(offline.body, "hasGivenUp"), true),
        same("the banner is the offline one", [text(banner.body, "title"), text(banner.body, "actions", "0", "target", "url") || list(banner.body, "actions").map((a) => text(a, "target", "url"))[0]], ["$dms_assistant.status.banner.offline.title", "/ai/sidecar/restart"]),
      ]);
      const tab = await ctx.tab();
      await tab.signIn("admin");
      await tab.goto("/modules/ai/settings");
      await ctx.verify("the Settings page says so", [
        pageHas(tab, "the banner", /The assistant is offline/),
        pageHas(tab, "its explanation", /Its sidecar isn't running\. Restart it to use the assistant again\./),
      ]);
      await tab.click({ role: "button", name: "Restart assistant" });
      const back = await statusIs(ctx, READY, 120_000);
      await ctx.verify("the button restarts it", [same("ready again", text(back.status, "status"), "ready"), tab.visible({ role: "button", name: "Restart assistant" }, { hidden: true, timeoutMs: 30_000 })]);
    },
  },
  {
    id: "the-sidecar-listens-on-loopback-only",
    integration: true,
    title: "the sidecar's listening socket is bound to 127.0.0.1, and a connection to the same port on the machine's own network address is refused",
    entryPoint: "the sidecar's port, /proc/net/tcp",
    async run(/** @type {Ctx} */ ctx) {
      await freshSidecar(ctx);
      const lock = sidecarLock(ctx);
      const hex = (lock?.port ?? 0).toString(16).toUpperCase().padStart(4, "0");
      const listeners = readFileSync("/proc/net/tcp", "utf8").split("\n").slice(1).map((line) => line.trim().split(/\s+/)).filter((cols) => cols[3] === "0A" && cols[1]?.endsWith(`:${hex}`)).map((cols) => cols[1]?.split(":")[0]);
      const tcp6 = readFileSync("/proc/net/tcp6", "utf8").split("\n").slice(1).map((line) => line.trim().split(/\s+/)).filter((cols) => cols[3] === "0A" && cols[1]?.endsWith(`:${hex}`)).length;
      await ctx.verify("the socket", [same("one listener, on 127.0.0.1", listeners, ["0100007F"]), same("and none on IPv6", tcp6, 0)]);
      const lan = Object.values(networkInterfaces()).flat().find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address;
      const reach = (/** @type {string} */ host) => new Promise((resolve) => {
        const socket = connect({ host, port: lock?.port ?? 0, timeout: 4000 });
        socket.on("connect", () => { socket.destroy(); resolve("connected"); });
        socket.on("error", (/** @type {NodeJS.ErrnoException} */ error) => resolve(String(error.code)));
        socket.on("timeout", () => { socket.destroy(); resolve("timeout"); });
      });
      const outside = String(await reach(lan ?? "192.0.2.1"));
      await ctx.verify("who can connect", [
        same("loopback connects", await reach("127.0.0.1"), "connected"),
        check("this machine has a network address to try", lan !== undefined, lan),
        check(`the network address ${lan} is refused`, outside === "ECONNREFUSED", outside),
      ]);
    },
  },
  {
    id: "an-openai-api-key-is-ignored-with-one-warning-per-start",
    integration: true,
    title: "with OPENAI_API_KEY set the sidecar logs the documented warning once for the start, and without it no warning",
    entryPoint: "OPENAI_API_KEY, the sidecar log",
    async run(/** @type {Ctx} */ ctx) {
      const WARNING = "OPENAI_API_KEY is ignored: Codex now runs on your ChatGPT plan. Sign in with ChatGPT from Assistant › Settings.";
      const count = () => readFileSync(sidecarPath(ctx, "sidecar.log"), "utf8").split(WARNING).length - 1;
      await freshSidecar(ctx);
      await ctx.verify("without the variable", [same("no warning", count(), 0)]);
      await withEnv(ctx, { OPENAI_API_KEY: "sk-verify-not-a-key" }, async () => {
        await statusIs(ctx, (status) => text(status, "status") === "ready", 90_000);
        await ai(ctx, "a few requests", "GET", "/settings");
        await ai(ctx, "and another", "GET", "/metrics/usage");
        await pause(1500);
        const log = readFileSync(sidecarPath(ctx, "sidecar.log"), "utf8");
        await ctx.verify("with the variable", [
          same("exactly one warning for the start", count(), 1),
          check("it is a warning line of the Codex provider", /\[[^\]]*codex[^\]]*\][^\n]*OPENAI_API_KEY is ignored/i.test(log), log.slice(-300)),
          same("the setting of Codex is unchanged", pick((await ai(ctx, "settings", "GET", "/settings")).body, "provider"), "claude"),
        ]);
      });
    },
  },
  {
    id: "an-idle-sidecar-exits-after-its-idle-timeout-and-the-next-probe-starts-it",
    integration: true,
    title: "with DMS_ASSISTANT_IDLE_SHUTDOWN_MS set, a sidecar that only the backend talks to exits one timeout after it started; the next sidecar probe starts another, and a health check made part-way through its timeout postpones its exit by a whole timeout",
    entryPoint: "DMS_ASSISTANT_IDLE_SHUTDOWN_MS, the sidecar's idle timer, GET /ai/sidecar-info, the sidecar's GET /health",
    async run(/** @type {Ctx} */ ctx) {
      const beganAt = Date.now();
      await withEnv(ctx, { DMS_ASSISTANT_IDLE_SHUTDOWN_MS: String(IDLE_TIMEOUT_MS) }, async () => {
        await statusIs(ctx, READY, 60_000);
        const first = sidecarLock(ctx);
        const startedAt = statSync(sidecarPath(ctx, "sidecar.lock")).mtimeMs;
        const gone = await until(() => first !== null && !alive(first.pid), { timeoutMs: startedAt + IDLE_TIMEOUT_MS + IDLE_MARGIN_MS - Date.now(), everyMs: 200 });
        const exitedAt = Date.now();
        await ctx.verify("the idle timer armed at start", [
          check(`gone within ${IDLE_MARGIN_MS} ms of the timeout after its start, with only the backend having spoken to it`, Boolean(gone), `${Math.round(exitedAt - startedAt)} ms`),
          check(`and not before ${IDLE_TIMEOUT_MS} ms since the restart began`, exitedAt - beganAt >= IDLE_TIMEOUT_MS, `${exitedAt - beganAt} ms`),
        ]);
        const probe = await ai(ctx, "the probe", "GET", "/sidecar-info");
        const back = await statusIs(ctx, READY, 90_000);
        const second = sidecarLock(ctx);
        await ctx.verify("the next probe", [
          same("answers that it runs", pick(probe.body, "isRunning"), true),
          same("the assistant is ready again", text(back.status, "status"), "ready"),
          check("another process", second !== null && second.pid !== first?.pid && alive(second.pid), `${first?.pid} -> ${second?.pid}`),
        ]);
        await pause(IDLE_TIMEOUT_MS / 3);
        const touchedAt = Date.now();
        const touch = await fetch(`http://127.0.0.1:${second?.port}/health`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
        const secondGone = await until(() => second !== null && !alive(second.pid), { timeoutMs: touchedAt + IDLE_TIMEOUT_MS + IDLE_MARGIN_MS - Date.now(), everyMs: 200 });
        const exitedAfterTouch = Date.now() - touchedAt;
        await ctx.verify("a health check postpones the exit", [
          same("the health check answered", touch?.status, 200),
          check(`gone within ${IDLE_MARGIN_MS} ms of one timeout after the health check`, Boolean(secondGone), `${exitedAfterTouch} ms`),
          check(`and not more than ${IDLE_EARLY_MS} ms before it`, exitedAfterTouch >= IDLE_TIMEOUT_MS - IDLE_EARLY_MS, `${exitedAfterTouch} ms`),
        ]);
      });
    },
  },
  {
    id: "dms-assistant-0-starts-the-backend-without-a-sidecar",
    title: "DMS_ASSISTANT=0 starts the backend with no sidecar: the status is offline and disabled, the banner has no restart button, and every route that needs the sidecar answers 503 or empty figures",
    entryPoint: "DMS_ASSISTANT=0, GET /ai/status, /ai/status/banner, /ai/settings, /ai/metrics/usage, the Settings page",
    async run(/** @type {Ctx} */ ctx) {
      await withEnv(ctx, { DMS_ASSISTANT: "0" }, async () => {
        const status = await ai(ctx, "status", "GET", "/status");
        const banner = await ai(ctx, "banner", "GET", "/status/banner");
        const info = await ai(ctx, "sidecar info", "GET", "/sidecar-info");
        const settings = await ai(ctx, "settings", "GET", "/settings");
        const put = await ai(ctx, "settings write", "PUT", "/settings", { body: { thinking: "low" } });
        const usage = await ai(ctx, "a figure", "GET", "/metrics/usage");
        const lock = sidecarLock(ctx);
        await ctx.verify("no sidecar", [
          same("offline", text(status.body, "status"), "offline"),
          same("disabled and not running", [pick(status.body, "disabled"), pick(status.body, "isRunning")], [true, false]),
          same("the probe agrees and does not start one", [pick(info.body, "disabled"), pick(info.body, "isRunning")], [true, false]),
          same("no sidecar was spawned", lock === null || !alive(lock.pid), true),
          same("the banner says the configuration turned it off", text(banner.body, "description"), "$dms_assistant.status.banner.offline.disabled"),
          same("the banner carries no restart action", list(banner.body, "actions").length, 0),
          same("settings are unavailable", settings.status, 503),
          same("a write is unavailable too", put.status, 503),
          same("a figure answers empty, not an error", usage.status, 200),
        ]);
        await ctx.verify("the Settings page", await settingsWithoutSidecar(ctx));
      });
      const back = await statusIs(ctx, READY, 60_000);
      await ctx.verify("without the variable it starts again", [same("ready", text(back.status, "status"), "ready")]);
    },
  },
  {
    id: "a-backend-that-crashed-leaves-no-sidecar-for-long",
    integration: true,
    title: "stopping the project stops the sidecar, and a sidecar left behind by a killed backend is stopped by the next start",
    entryPoint: "SIGTERM and SIGKILL of the backend, the next project start",
    async run(/** @type {Ctx} */ ctx) {
      await freshSidecar(ctx);
      const backend = ctx.state.processes.find((entry) => entry.name === "backend");
      const left = sidecarLock(ctx);
      if (!backend) throw new Error("the run has no backend process");
      process.kill(backend.pid, "SIGKILL");
      await pause(1500);
      const survived = left !== null && alive(left.pid);
      await ctx.restartBackend();
      const ready = await statusIs(ctx, READY, 60_000);
      const now = sidecarLock(ctx);
      const gone = await until(() => left !== null && !alive(left.pid), { timeoutMs: 30_000 });
      await ctx.verify("the crash leaves one behind and the next start removes it", [
        check("the killed backend's sidecar was still running", survived, `pid ${left?.pid}`),
        check("the next start stopped it", Boolean(gone), `pid ${left?.pid}`),
        check("a new one runs", now !== null && now.pid !== left?.pid && alive(now.pid), `${left?.pid} -> ${now?.pid}`),
        same("ready", text(ready.status, "status"), "ready"),
      ]);
      const before = sidecarLock(ctx);
      const live = ctx.state.processes.find((entry) => entry.name === "backend");
      if (!live) throw new Error("the restarted backend has no process");
      process.kill(live.pid, "SIGTERM");
      const stopped = await until(() => before !== null && !alive(before.pid), { timeoutMs: 30_000 });
      await ctx.verify("stopping the project stops the sidecar", [check("the sidecar is gone", Boolean(stopped), `pid ${before?.pid}`)]);
      await ctx.restartBackend();
    },
  },
  {
    id: "a-production-start-runs-the-sidecar-for-analyst-only",
    tag: "@smoke",
    title: "a production start (ajs project start, NODE_ENV unset) starts the sidecar without the development flag and offers the owner Analyst only",
    entryPoint: "ajs project start, GET /ai/sidecar-info, /ai/status",
    backend: "production",
    async run(/** @type {Ctx} */ ctx) {
      await stopBackend(ctx);
      rmSync(sidecarPath(ctx), { recursive: true, force: true });
      await ctx.restartBackend();
      const info = await ai(ctx, "sidecar info", "GET", "/sidecar-info");
      const ready = await statusIs(ctx, READY, 60_000);
      const lock = sidecarLock(ctx);
      await ctx.verify("the sidecar runs, for Analyst only", [
        same("the probe", [pick(info.body, "disabled"), pick(info.body, "modes")], [false, ["analyst"]]),
        same("the status", text(ready.status, "status"), "ready"),
        check("a sidecar runs", lock !== null && alive(lock.pid), `pid ${lock?.pid}`),
      ]);
    },
  },
  ...mcpJsonJourneys,
  ...logoutJourneys,
  ]),
);

/** The user-facing files these journeys cover, as globs relative to the repository root. */
export const covers = [
  "src/lifecycle/**",
  "src/constants/project-mcp.ts",
  "src/routes/health.ts",
  "src/routes/sidecar-info.ts",
  "src/runtime-mode.ts",
  "src/routes/status.ts",
  "src/routes/status-shapes.ts",
  "src/routes/banner.ts",
  "src/routes/content-json.ts",
  "src/routes/sidecar-results.ts",
  "src/types/status.ts",
  "sidecar/src/index.ts",
  "sidecar/src/server/idle-shutdown.ts",
  "sidecar/src/server/message-gate.ts",
  "sidecar/src/server/routing.ts",
  "sidecar/src/server/forget-conversation.ts",
  "sidecar/src/server/user-data-routes.ts",
  "sidecar/src/server/services.ts",
  "sidecar/src/state/sidecar-version.ts",
  "sidecar/src/server/http.ts",
  "sidecar/src/server/http-io.ts",
  "sidecar/src/server/http-params.ts",
  "sidecar/src/server/http-routes.ts",
  "sidecar/src/server/status-routes.ts",
  "sidecar/src/state/lock.ts",
  "sidecar/src/state/atomic-file.ts",
];
