#!/usr/bin/env node
// Remotion Studio MCP server for Vicuna. Zero dependencies: JSON-RPC over stdio.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import TEMPLATE_FILES from "./template.json" with { type: "json" };

const VERSION = "1.1.0";
const ROOT = path.resolve(process.env.REMOTION_PROJECTS_DIR || path.join(os.homedir(), "remotion-videos"));
const PORT = Number(process.env.REMOTION_STUDIO_PORT || 3123);
const STATE = path.join(ROOT, ".studio.json");
const isWin = process.platform === "win32";
const npm = isWin ? "npm.cmd" : "npm";
// Bundled release: a `bun build --compile` binary. It installs packages and runs
// Remotion's Bun entry (remotionb) by re-running itself as bun, so users need
// no Node, npm or git. The npx install keeps using the user's Node.
const BUNDLED = typeof Bun !== "undefined";
const bunEnv = () => ({ ...process.env, BUN_BE_BUN: "1" });
const cliEntry = (d) => path.join(d, "node_modules", "@remotion", "cli", BUNDLED ? "remotionb-cli.js" : "remotion-cli.js");
const runEnv = (extra = {}) => ({ ...(BUNDLED ? bunEnv() : process.env), ...extra });

const INSTRUCTIONS = `Remotion video studio (code-first video editing with a live browser preview).
- Projects live in ${ROOT}/<name>. Create one with new_project; list with list_projects.
- Edit videos by editing code: scenes are the defaultProps array in src/Root.tsx (id, title, subtitle, color, seconds, optional image = filename in public/). Rendering logic is src/Main.tsx. Composition id is "Main". Keep defaultProps an inline literal so the studio's Save button can write panel edits back; re-read Root.tsx before editing because the user may have saved changes from the studio.
- Preview: studio_start(project) then call vicuna-mcp share_port with the returned port and give the user the tailnet URL (+ /Main). Use studio_status first in a new session to see what is running. The studio hot-reloads on file changes.
- The user's timestamps convert to frames: frame = seconds * fps (fps is 30 unless changed). Use still(project, frame) to look at a frame yourself.
- Export only when the user asks: render(project) runs in the background; poll render_status.
- The studio port is unauthenticated; share it only through share_port (tailnet).`;

// ---------- helpers ----------
const ok = (text) => ({ content: [{ type: "text", text: typeof text === "string" ? text : JSON.stringify(text, null, 2) }] });
const fail = (text) => ({ content: [{ type: "text", text }], isError: true });

function projectDir(name) {
  if (typeof name !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new Error("project must be lowercase letters, digits and dashes");
  return path.join(ROOT, name);
}
function requireProject(name) {
  const d = projectDir(name);
  if (!fs.existsSync(path.join(d, "package.json"))) throw new Error(`no project ${name}; create it with new_project`);
  if (!fs.existsSync(path.join(d, "node_modules", "@remotion", "cli"))) throw new Error(`project ${name} has no node_modules; run new_project again or npm ci in ${d}`);
  return d;
}
const cliJs = cliEntry;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return {}; } };
const writeState = (s) => { fs.mkdirSync(ROOT, { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(s, null, 2)); };
const ping = (port) => new Promise((res) => {
  const r = http.get({ host: "127.0.0.1", port, path: "/", timeout: 1500 }, (x) => { x.resume(); res(true); });
  r.on("error", () => res(false)); r.on("timeout", () => { r.destroy(); res(false); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function kill(pid) { try { isWin ? spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"]) : process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid); } catch {} } }
const tail = (f, n = 15) => { try { return fs.readFileSync(f, "utf8").split("\n").slice(-n).join("\n"); } catch { return ""; } };

// ---------- tools ----------
async function studioStatus() {
  const s = readState().studio;
  if (!s) return { running: false, projectsDir: ROOT };
  const up = alive(s.pid) && (await ping(s.port));
  return { running: up, project: s.project, port: s.port, url: `http://localhost:${s.port}/Main`, path: path.join(ROOT, s.project), log: s.log, ...(up ? {} : { lastLog: tail(s.log, 8) }), next: up ? "call vicuna-mcp share_port with this port to give the user a tailnet URL" : "studio_start to launch" };
}

async function studioStop() {
  const st = readState();
  if (st.studio && alive(st.studio.pid)) kill(st.studio.pid);
  delete st.studio; writeState(st);
  return "stopped";
}

async function studioStart({ project }) {
  const d = requireProject(project);
  const cur = await studioStatus();
  if (cur.running && cur.project === project) return cur;
  await studioStop();
  if (await ping(PORT)) throw new Error(`port ${PORT} is busy with something else; set REMOTION_STUDIO_PORT`);
  const log = path.join(d, "studio.log");
  const fd = fs.openSync(log, "w");
  const p = spawn(process.execPath, [cliJs(d), "studio", "--port", String(PORT), "--no-open"], { cwd: d, detached: true, stdio: ["ignore", fd, fd], env: runEnv({ BROWSER: "none" }), windowsHide: true });
  p.unref();
  writeState({ ...readState(), lastProject: project, studio: { pid: p.pid, port: PORT, project, log, started: new Date().toISOString() } });
  for (let i = 0; i < 60; i++) { await sleep(1000); if (await ping(PORT)) return studioStatus(); if (!alive(p.pid)) break; }
  throw new Error("studio did not come up:\n" + tail(log));
}

// Buttons (no arguments): reuse the running/last project, else the newest, else create one.
function defaultProject() {
  const last = readState().lastProject;
  if (last && fs.existsSync(path.join(ROOT, last, "package.json"))) return last;
  const list = listProjects().projects.sort((a, b) => b.modified.localeCompare(a.modified));
  return list[0]?.name;
}
async function studioOpen() {
  const cur = await studioStatus();
  if (cur.running) return cur;
  let project = defaultProject();
  if (!project) { project = "my-video"; await newProject({ project }); }
  return studioStart({ project });
}
async function studioRestart() {
  const project = readState().studio?.project || defaultProject();
  if (!project) throw new Error("no project yet; use Start & open");
  await studioStop();
  return studioStart({ project });
}

/** Write the embedded starter template (`template.json`: relative path -> text). */
function writeTemplate(d) {
  for (const [rel, text] of Object.entries(TEMPLATE_FILES)) {
    const f = path.join(d, ...rel.split("/"));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
}

/** Remotion downloads ~240 MB of headless Chrome into node_modules/.remotion
 *  on a project's first render. Point every project at one copy per Remotion
 *  version (the Chrome build follows it), so it downloads once. Best-effort. */
function linkSharedBrowser(d) {
  try {
    const link = path.join(d, "node_modules", ".remotion");
    if (fs.existsSync(link)) return;
    const ver = JSON.parse(fs.readFileSync(path.join(d, "node_modules", "remotion", "package.json"), "utf8")).version;
    const shared = path.join(ROOT, ".shared", `remotion-browser-${ver}`);
    fs.mkdirSync(shared, { recursive: true });
    fs.symlinkSync(shared, link, isWin ? "junction" : "dir");
  } catch {}
}

async function newProject({ project }) {
  const d = projectDir(project);
  if (!fs.existsSync(d)) writeTemplate(d);
  if (!fs.existsSync(path.join(d, "node_modules", "@remotion", "cli"))) {
    const r = BUNDLED
      ? spawnSync(process.execPath, ["install"], { cwd: d, encoding: "utf8", env: bunEnv(), timeout: 600000, windowsHide: true })
      : spawnSync(npm, ["ci", "--no-audit", "--no-fund", "--prefer-offline"], { cwd: d, encoding: "utf8", shell: isWin, timeout: 600000 });
    if (r.status !== 0) throw new Error(`${BUNDLED ? "bun install" : "npm ci"} failed:\n` + (r.stderr || r.stdout || "").slice(-2000));
    // bun writes bun.lock; two lockfiles make Remotion warn on every start
    if (BUNDLED) fs.rmSync(path.join(d, "package-lock.json"), { force: true });
  }
  linkSharedBrowser(d);
  return { project, path: d, edit: path.join(d, "src", "Root.tsx"), next: "studio_start to preview" };
}

function listProjects() {
  if (!fs.existsSync(ROOT)) return { projectsDir: ROOT, projects: [] };
  const projects = fs.readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(ROOT, e.name, "package.json"))).map((e) => {
    const out = path.join(ROOT, e.name, "out");
    return { name: e.name, modified: fs.statSync(path.join(ROOT, e.name, "src")).mtime.toISOString(), outputs: fs.existsSync(out) ? fs.readdirSync(out) : [] };
  });
  return { projectsDir: ROOT, projects };
}

function still({ project, frame }) {
  const d = requireProject(project);
  const f = Math.max(0, Math.floor(Number(frame) || 0));
  const out = path.join(d, "out", `frame-${f}.png`);
  const r = spawnSync(process.execPath, [cliJs(d), "still", "Main", out, `--frame=${f}`], { cwd: d, encoding: "utf8", env: runEnv(), timeout: 600000, windowsHide: true });
  if (r.status !== 0) throw new Error("still failed:\n" + (r.stderr || r.stdout).slice(-2000));
  return { image: out, frame: f, hint: "Read the PNG to look at it, or vicuna-mcp show_image to show the user." };
}

function render({ project, output }) {
  const d = requireProject(project);
  const name = (output || "video").replace(/[^a-zA-Z0-9_-]/g, "") || "video";
  const st = readState(); const job = st.renders?.[project];
  if (job && alive(job.pid)) return { already: "rendering", ...job };
  const out = path.join(d, "out", `${name}.mp4`); const log = path.join(d, "render.log");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const fd = fs.openSync(log, "w");
  const p = spawn(process.execPath, [cliJs(d), "render", "Main", out], { cwd: d, detached: true, stdio: ["ignore", fd, fd], env: runEnv(), windowsHide: true });
  p.unref();
  st.renders = { ...(st.renders || {}), [project]: { pid: p.pid, out, log, started: new Date().toISOString() } }; writeState(st);
  return { rendering: true, out, next: "poll render_status" };
}

function renderStatus({ project }) {
  projectDir(project);
  const job = readState().renders?.[project];
  if (!job) return "no render started";
  const running = alive(job.pid);
  const done = !running && fs.existsSync(job.out) && fs.statSync(job.out).mtimeMs >= Date.parse(job.started);
  return { running, done, failed: !running && !done, out: job.out, log: tail(job.log, running ? 3 : 10) };
}

const P = { type: "object", properties: { project: { type: "string", description: "project name (lowercase, digits, dashes)" } }, required: ["project"] };
const TOOLS = {
  studio_status: { d: "Is the Remotion studio running? Returns project, port, local URL. Call first in a new session.", s: { type: "object", properties: {} }, f: studioStatus },
  studio_start: { d: "Start (or switch) the live studio for a project. Runs independently of this session. Then share_port the returned port.", s: P, f: studioStart },
  studio_open: { d: "Make sure the studio is running (the running or last-used project; creates my-video if there are none) and return its URL.", s: { type: "object", properties: {} }, f: studioOpen },
  studio_restart: { d: "Restart the studio on its current project (e.g. after a crash or dependency change).", s: { type: "object", properties: {} }, f: studioRestart },
  studio_stop: { d: "Stop the studio.", s: { type: "object", properties: {} }, f: studioStop },
  list_projects: { d: "List video projects and their rendered outputs.", s: { type: "object", properties: {} }, f: listProjects },
  new_project: { d: "Create a project from the pinned starter template (4 demo scenes) and install dependencies. Idempotent.", s: P, f: newProject },
  still: { d: "Render one frame to PNG so you can look at it.", s: { ...P, properties: { ...P.properties, frame: { type: "integer" } }, required: ["project", "frame"] }, f: still },
  render: { d: "Export the video to out/<output>.mp4 in the background. Only when the user asks to export.", s: { ...P, properties: { ...P.properties, output: { type: "string", description: "file name without extension, default video" } } }, f: render },
  render_status: { d: "Progress or result of the last render for a project.", s: P, f: renderStatus },
};

// ---------- JSON-RPC over stdio ----------
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
async function handle(m) {
  const { id, method, params } = m;
  if (id === undefined) return; // notification
  try {
    if (method === "initialize") return send({ jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "remotion-studio", version: VERSION }, instructions: INSTRUCTIONS } });
    if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return send({ jsonrpc: "2.0", id, result: { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.d, inputSchema: t.s })) } });
    if (method === "tools/call") {
      const t = TOOLS[params?.name];
      if (!t) return send({ jsonrpc: "2.0", id, error: { code: -32602, message: "unknown tool" } });
      let r; try { r = ok(await t.f(params.arguments || {})); } catch (e) { r = fail(String(e.message || e)); }
      return send({ jsonrpc: "2.0", id, result: r });
    }
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: "method not found" } });
  } catch (e) { send({ jsonrpc: "2.0", id, error: { code: -32603, message: String(e) } }); }
}
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) { try { handle(JSON.parse(line)); } catch {} } } });
