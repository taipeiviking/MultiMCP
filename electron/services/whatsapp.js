// WhatsApp connector service.
//
// Different shape from signal.js / telegram.js: there is no account to link and
// no session of our own. The connector attaches to the user's already signed-in
// WhatsApp Desktop (a WebView2 shell around WhatsApp Web) over a localhost
// debugging endpoint, and reads through that client's own session. See
// python/multimcp-whatsapp/src/multimcp_whatsapp/bridge.py for the mechanics
// and why WhatsApp has to be STARTED BY US for the endpoint to exist.
//
// So "setup" here is one switch — whatsappEnabled — plus keeping WhatsApp
// reachable. All of that logic lives in the Python bridge (the MCP servers need
// it too, to start WhatsApp on demand); this file only shells out to its CLI,
// so there is exactly one implementation of attach / start / restart.

const { execFile, spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const credentials = require("./credentials");
const serverManager = require("./serverManager");
const log = require("./logger");

// Pinned debugging port: 7583 is Signal's, 7584 Telegram's, 7585 WhatsApp's.
const WHATSAPP_CDP_PORT = 7585;
const STATUS_TIMEOUT_MS = 20000;
const CONNECT_TIMEOUT_MS = 200000; // a restart + first sync can take a couple of minutes

function dataDir() {
  const s = credentials.readSettings();
  return s.whatsappDataDir || path.join(os.homedir(), ".multimcp", "whatsapp");
}

function serverSrcPath() {
  const candidates = [];
  try {
    const { app } = require("electron");
    if (app.isPackaged && process.resourcesPath) {
      candidates.push(path.join(process.resourcesPath, "mcp-whatsapp"));
    }
  } catch {
    /* not in electron */
  }
  candidates.push(path.join(__dirname, "..", "..", "python", "multimcp-whatsapp"));
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "pyproject.toml"))) return c;
  }
  return null;
}

async function uvPath() {
  const uvx = await serverManager.resolveUvxPath();
  if (!uvx) return null;
  const uv = path.join(path.dirname(uvx), process.platform === "win32" ? "uv.exe" : "uv");
  return fs.existsSync(uv) ? uv : null;
}

// The venv's console python — launched directly as the config command so the AI
// client's own no-window flag applies (see telegram.js venvPython for the story).
function venvPython(src) {
  const p = path.join(src, ".venv", "Scripts", process.platform === "win32" ? "python.exe" : "python");
  return fs.existsSync(p) ? p : null;
}

function settings() {
  const s = credentials.readSettings();
  return {
    enabled: !!s.whatsappEnabled,
    // Default ON: a WhatsApp the user started themselves has no endpoint, and
    // the AI can only reach it after one restart.
    autoRestart: s.whatsappAutoRestart !== false,
    // Default OFF: reading is the point of the connector; sending from the
    // user's own account is a separate, explicit opt-in.
    allowSend: s.whatsappAllowSend === true,
  };
}

// The switches as the MCP servers must see them RIGHT NOW. A server already
// running inside an AI client keeps the environment it was started with until
// that client restarts, so "Turn off" and unticking "Allow sending" would not
// reach it — observed live: after Turn off, the next tool call from an open
// Claude Desktop restarted WhatsApp with the endpoint and read on. server.py
// reads this file on every call and refuses when it says no.
function writeLiveState() {
  const { enabled, allowSend } = settings();
  try {
    const dir = dataDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "state.json");
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ enabled, allow_send: allowSend, updated: new Date().toISOString() }));
    fs.renameSync(tmp, file);
  } catch (e) {
    log.warn("whatsapp", "could not write live state", { message: String(e.message || e) });
  }
}

function bridgeEnv() {
  return {
    WHATSAPP_CDP_PORT: String(WHATSAPP_CDP_PORT),
    WHATSAPP_DATA_DIR: dataDir(),
    WHATSAPP_AUTO_RESTART: settings().autoRestart ? "1" : "0",
    WHATSAPP_ALLOW_SEND: settings().allowSend ? "1" : "0",
  };
}

// Run one bridge CLI command and parse its single JSON line.
async function bridge(command, extraArgs = [], timeoutMs = STATUS_TIMEOUT_MS) {
  const src = serverSrcPath();
  if (!src) throw new Error("The WhatsApp engine is not bundled with this build.");
  const vpy = venvPython(src);
  const uv = vpy ? null : await uvPath();
  if (!vpy && !uv) throw new Error("The WhatsApp engine could not be started (uv missing).");
  const [cmd, args] = vpy
    ? [vpy, ["-m", "multimcp_whatsapp.bridge", command, ...extraArgs]]
    : [uv, ["run", "--project", src, "multimcp-whatsapp-bridge", command, ...extraArgs]];
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { cwd: src, env: Object.assign({}, process.env, bridgeEnv()), windowsHide: true, timeout: timeoutMs, maxBuffer: 1 << 20 },
      (err, stdout) => {
        const line = String(stdout || "").trim().split(/\r?\n/).pop();
        try {
          resolve(JSON.parse(line));
        } catch {
          reject(new Error(err ? `WhatsApp engine failed: ${err.message}` : "WhatsApp engine returned no status."));
        }
      }
    );
  });
}

// What the card shows. `state` is the single thing the UI switches on:
//   unavailable   engine not bundled
//   not-installed WhatsApp Desktop missing
//   off           installed, connector not enabled
//   stopped       enabled, WhatsApp not running (it is started on demand)
//   detached      enabled, WhatsApp running WITHOUT the endpoint (needs a restart)
//   signed-out    attached, but WhatsApp Desktop is not linked / still syncing
//   connected     attached and readable
function deriveState(enabled, st) {
  if (!st.installed) return "not-installed";
  if (!enabled) return "off";
  if (st.attached) return st.ready ? "connected" : "signed-out";
  return st.running ? "detached" : "stopped";
}

async function getStatus() {
  const { enabled, autoRestart, allowSend } = settings();
  const base = { enabled, autoRestart, allowSend, port: WHATSAPP_CDP_PORT, serverSrc: serverSrcPath(), dataDir: dataDir() };
  if (!base.serverSrc) return Object.assign(base, { state: "unavailable" });
  // Off (the default for every user): answer without spawning the engine, so a
  // connector nobody enabled costs the dashboard nothing. A missing WhatsApp
  // install is reported when the user tries to turn it on.
  if (!enabled) return Object.assign(base, { state: "off", installed: true });
  try {
    const st = await bridge("status");
    if (st.phone && st.phone !== credentials.readSettings().whatsappAccount) {
      credentials.patchSettings({ whatsappAccount: st.phone });
    }
    return Object.assign(base, st, { state: deriveState(enabled, st), account: st.phone || null });
  } catch (e) {
    return Object.assign(base, { state: enabled ? "stopped" : "off", installed: true, error: String(e.message || e) });
  }
}

// Start WhatsApp with the endpoint, restarting it if it runs without one.
// `force` = the user clicked a button, so restart even when autoRestart is off.
async function connect({ force = false } = {}) {
  const args = force || settings().autoRestart ? [] : ["--no-restart"];
  const st = await bridge("connect", args, CONNECT_TIMEOUT_MS);
  log.info("whatsapp", "connect", { attached: !!st.attached, ready: !!st.ready, error: st.error || null });
  return st;
}

async function enable() {
  credentials.patchSettings({ whatsappEnabled: true });
  writeLiveState();
  log.info("whatsapp", "connector enabled");
  let error = null;
  try {
    const st = await connect({ force: true });
    error = st.error || null;
  } catch (e) {
    error = String(e.message || e);
  }
  return { ok: true, error };
}

// Turn the connector off AND close the endpoint (restart WhatsApp normally) —
// "off" must mean nothing on this PC can reach the session any more.
async function disable() {
  // Sending is re-armed deliberately each time, never inherited from last time.
  credentials.patchSettings({ whatsappEnabled: false, whatsappAllowSend: false });
  writeLiveState(); // before the restart, so no running server can bring the endpoint back
  log.info("whatsapp", "connector disabled");
  try {
    const r = await bridge("disconnect", [], CONNECT_TIMEOUT_MS);
    return { ok: true, restarted: !!r.restarted, error: r.error || null };
  } catch (e) {
    return { ok: true, restarted: false, error: String(e.message || e) };
  }
}

function setAutoRestart(on) {
  credentials.patchSettings({ whatsappAutoRestart: !!on });
  return { ok: true };
}

// Switching ON takes effect for an AI client once its config entry is rewritten
// and the client restarted (WHATSAPP_ALLOW_SEND is in CRITICAL_ENV, so the strip
// shows "out of date" until then) — the send tool is registered at server
// start. Switching OFF takes effect at once: running servers read state.json.
function setAllowSend(on) {
  credentials.patchSettings({ whatsappAllowSend: !!on });
  writeLiveState();
  log.info("whatsapp", "allow sending", { on: !!on });
  return { ok: true };
}

// Env keys whose drift makes a written client-config entry stale.
const CRITICAL_ENV = ["WHATSAPP_CDP_PORT", "WHATSAPP_DATA_DIR", "WHATSAPP_AUTO_RESTART", "WHATSAPP_ALLOW_SEND"];

// The client-config entry, or null when it should not exist. Present whenever
// the connector is enabled — not only while WhatsApp happens to be running —
// because the server starts WhatsApp itself when a tool is called.
async function buildEntryParts() {
  if (!settings().enabled) return null;
  const src = serverSrcPath();
  const uv = await uvPath();
  if (!src || !uv) return null;
  const vpy = venvPython(src);
  return {
    command: vpy || uv,
    args: vpy ? ["-m", "multimcp_whatsapp.server"] : ["run", "--project", src, "multimcp-whatsapp"],
    env: bridgeEnv(),
  };
}

function endpointOpen() {
  return new Promise((resolve) => {
    const sock = require("net").connect({ host: "127.0.0.1", port: WHATSAPP_CDP_PORT });
    const done = (v) => {
      sock.destroy();
      resolve(v);
    };
    sock.setTimeout(500, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}

// Sync the package venv quietly at startup (same reason as telegram.prewarm),
// then, if the connector is on and WhatsApp is ALREADY running without the
// endpoint (typical after login: Windows restored it before we started), fix
// that now rather than in the middle of the user's first AI request. WhatsApp is
// never started from here when it is not running — that stays on demand.
async function prewarm() {
  writeLiveState(); // also covers installs upgraded from a version that never wrote it
  const uv = await uvPath();
  const src = serverSrcPath();
  if (!uv || !src) return;
  try {
    await new Promise((resolve) => {
      const child = spawn(uv, ["sync", "--project", src], { windowsHide: true, stdio: "ignore", detached: false });
      child.on("error", resolve);
      child.on("exit", resolve);
    });
    const { enabled, autoRestart } = settings();
    if (!enabled) {
      // Off must mean the endpoint is closed. It can be left open by a version
      // before v0.11.2, where a running AI-client server reopened it after
      // "Turn off" (observed live). Cheap TCP probe first, so a connector that
      // was never used still costs nothing; disconnect only restarts WhatsApp
      // when the port really is WhatsApp's.
      if (await endpointOpen()) {
        const r = await bridge("disconnect", [], CONNECT_TIMEOUT_MS);
        if (r.restarted) log.info("whatsapp", "connector is off but the endpoint was open — closed it");
      }
      return;
    }
    if (!autoRestart) return;
    const st = await bridge("status");
    if (st.installed && st.running && !st.attached) {
      log.info("whatsapp", "running without endpoint at startup — reconnecting");
      await connect();
    }
  } catch (e) {
    log.warn("whatsapp", "prewarm failed", { message: String(e.message || e) });
  }
}

module.exports = {
  getStatus,
  connect,
  enable,
  disable,
  setAutoRestart,
  setAllowSend,
  prewarm,
  buildEntryParts,
  dataDir,
  CRITICAL_ENV,
  WHATSAPP_CDP_PORT,
};
