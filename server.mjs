#!/usr/bin/env node
// Remotion Studio MCP server for Vicuna. Zero dependencies: JSON-RPC over stdio.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import TEMPLATE_FILES from "./template.json" with { type: "json" };

const VERSION = "1.4.1";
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
- The studio port is unauthenticated; share it only through share_port (tailnet).
- src/vicuna-studio-theme.ts is generated from the user's theme/tint settings in Vicuna's Plugins panel; don't edit or delete it.`;

// ---------- studio theme (Vicuna plugin settings -> env) ----------
// Remotion Studio's colors are CSS variables (--remotion-studio-*). The theme
// is a generated module in the project that sets them only inside the studio
// (renders are untouched); the studio hot-reloads it, so changes apply live.
const THEMES = ["dark", "light", "high-contrast"];
const THEME = THEMES.includes(process.env.REMOTION_STUDIO_THEME) ? process.env.REMOTION_STUDIO_THEME : "dark";
const DEFAULT_ACCENT = "#0b84f3";
const ACCENT = /^#[0-9a-fA-F]{6}$/.test(process.env.REMOTION_STUDIO_ACCENT || "") ? process.env.REMOTION_STUDIO_ACCENT.toLowerCase() : DEFAULT_ACCENT;
const THEME_FILE = "vicuna-studio-theme.ts";
const THEME_JSON = "vicuna-studio-theme.json";
const THEME_IMPORT =`import "./vicuna-studio-theme";`;

function lightVars() {
  const v = {
    background: "#f6f7f9", "background-transparent": "rgba(246,247,249,0)", "input-background": "#ffffff",
    "tab-hover-background": "#eceef1", "light-color": "#1f2328", "light-text": "#57606a", "ruler-color": "#8c959f",
    "line-color": "#d0d7de", "splitter-color": "#d0d7de", "timeline-track-separator": "#e3e7eb", "light-gray": "#444c56",
    "keyboard-shortcut-key-color": "#24292f", "notification-background": "#ffffff", "render-status-background": "#eef1f4",
    "timeline-background-color": "#eef1f4", "timeline-negative-start-background-color": "#e1e5ea",
    "timeline-negative-start-border-color": "#c9d1d9", "timeline-selected-background-color": "#dbe7f5",
    "timeline-selected-label-background-color": "#57606a", "prism-text-color": "#24292f", "prism-background": "#f6f8fa",
    "computed-value-color": "rgba(0,0,0,0.45)", "error-code-frame-background": "#f6f8fa",
    "error-code-frame-line-background": "#eaeef2", "text-selection-background": "#cde4ff", white: "#1f2328",
  };
  for (const a of ["05", "06", "08", "10", "12", "15", "20", "25", "30", "35", "40", "45", "50", "60", "70", "72", "80", "90"]) v[`white-alpha-${a}`] = `rgba(0,0,0,${((+a / 100) * 0.9).toFixed(3)})`;
  for (const a of ["22", "28", "30", "40", "50", "60", "80", "85", "90"]) v[`black-alpha-${a}`] = `rgba(31,35,40,${((+a / 100) * 0.35).toFixed(3)})`;
  return v;
}

function accentVars(c) {
  const mix = (pct, other) => `color-mix(in srgb, ${c} ${pct}%, ${other})`;
  const v = {
    blue: c, "timeline-blue": c, "primary-button-background": c, "interactive-text": c, "focus-color": c,
    "blue-hovered": mix(80, "white"), "blue-disabled": mix(45, "transparent"),
    "easing-selected-background": mix(18, "transparent"),
  };
  for (const [k, pct] of [["timeline-drop-blue-alpha-12", 12], ["timeline-drop-blue-alpha-16", 16], ["timeline-drop-blue-alpha-75", 75], ["timeline-marquee-blue-alpha-16", 16], ["timeline-marquee-blue-alpha-75", 75]]) v[k] = mix(pct, "transparent");
  // the playhead is red by default: keep it visible against a custom tint
  if (c !== DEFAULT_ACCENT) v["timeline-playhead-color"] = "var(--remotion-studio-light-color)";
  return v;
}

/** The CSS + high-contrast flag for the given settings. */
export function themeState(theme = THEME, accent = ACCENT) {
  const vars = { ...(theme === "light" ? lightVars() : {}), ...(accent !== DEFAULT_ACCENT ? accentVars(accent) : {}) };
  let css = Object.keys(vars).length ? `:root,:where(:root){${Object.entries(vars).map(([k, x]) => `--remotion-studio-${k}:${x} !important;`).join("")}}` : "";
  // menus use a reset rule with a hard-coded white, not a variable
  if (theme === "light") css += "html .css-reset, html .css-reset *{color:#1f2328}";
  return { css, highContrast: theme === "high-contrast" };
}

/** The generated module's source for the current settings. */
export function themeModule(theme = THEME, accent = ACCENT) {
  return `// Generated by the Vicuna Remotion plugin (theme: ${theme}, tint: ${accent}). Change it in
// Vicuna's Plugins panel; edits here are overwritten. Studio only: renders are unaffected.
import { getRemotionEnvironment, staticFile } from "remotion";

type S = { css: string; highContrast: boolean };
const w = typeof window !== "undefined" ? (window as any) : null;

function apply(s: S) {
  let el = document.getElementById("vicuna-studio-theme");
  if (!el) {
    el = document.createElement("style");
    el.id = "vicuna-studio-theme";
    document.head.appendChild(el);
  }
  if (el.textContent !== s.css) el.textContent = s.css;
  const html = document.documentElement;
  if (s.highContrast) {
    html.setAttribute("data-remotion-high-contrast", "");
    html.dataset.vicunaHighContrast = "1";
  } else if (html.dataset.vicunaHighContrast) {
    html.removeAttribute("data-remotion-high-contrast");
    delete html.dataset.vicunaHighContrast;
  }
}

if (w && getRemotionEnvironment().isStudio) {
  apply(${JSON.stringify(themeState(theme, accent))});
  // Hot reload doesn't always reach the page (e.g. through a proxy such as
  // Tailscale), so also poll the settings file the plugin writes to public/.
  if (!w.__vicunaThemePoll) {
    w.__vicunaThemePoll = setInterval(async () => {
      try {
        const r = await fetch(staticFile("${THEME_JSON}") + "?t=" + Date.now(), { cache: "no-store" });
        if (r.ok) apply(await r.json());
      } catch {}
    }, 2000);
  }
}

// Studio ignores hot updates nobody accepts (no reload), so accept our own.
// @ts-ignore webpack/rspack HMR API
if (import.meta.webpackHot) import.meta.webpackHot.accept();
`;
}

/** Write the theme module into a project (only when it changed) and make sure src/index.ts imports it. */
function applyTheme(d) {
  try {
    const src = path.join(d, "src");
    if (!fs.existsSync(src)) return;
    const f = path.join(src, THEME_FILE);
    const text = themeModule();
    if (!fs.existsSync(f) || fs.readFileSync(f, "utf8") !== text) fs.writeFileSync(f, text);
    const pub = path.join(d, "public");
    fs.mkdirSync(pub, { recursive: true });
    const j = path.join(pub, THEME_JSON), json = JSON.stringify(themeState());
    if (!fs.existsSync(j) || fs.readFileSync(j, "utf8") !== json) fs.writeFileSync(j, json);
    const idx = path.join(src, "index.ts");
    if (fs.existsSync(idx)) {
      const cur = fs.readFileSync(idx, "utf8");
      if (!cur.includes(THEME_IMPORT)) fs.writeFileSync(idx, `${THEME_IMPORT}\n${cur}`);
    }
  } catch {}
}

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
function kill(pid, signal = "SIGTERM") { try { isWin ? spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"]) : process.kill(-pid, signal); } catch { try { process.kill(pid, signal); } catch {} } }
// A loopback ping misses listeners bound to a specific non-loopback address
// (e.g. a Tailscale share on the tailnet IP), which still block Remotion's
// all-interfaces bind. Probe-bind instead, on both families.
const bindable = (host, port) => new Promise((res) => {
  const srv = net.createServer();
  srv.once("error", () => res(false));
  srv.listen({ host, port }, () => srv.close(() => res(true)));
});
async function pickPort() {
  for (let p = PORT; p < PORT + 20; p++) if ((await bindable("0.0.0.0", p)) && (await bindable("::", p))) return p;
  throw new Error(`no free studio port in ${PORT}-${PORT + 19}; set REMOTION_STUDIO_PORT`);
}
const tail = (f, n = 15) => { try { return fs.readFileSync(f, "utf8").split("\n").slice(-n).join("\n"); } catch { return ""; } };

// ---------- tools ----------
async function studioStatus() {
  const all = await studioStatusOnly();
  let projects = [];
  try { projects = listProjects().projects.map((p) => p.name).sort(); } catch {}
  return { ...all, lastProject: readState().lastProject, projects };
}
async function studioStatusOnly() {
  const s = readState().studio;
  if (!s) return { running: false, projectsDir: ROOT, lastProject: readState().lastProject };
  const up = alive(s.pid) && (await ping(s.port));
  return { running: up, project: s.project, port: s.port, url: `http://localhost:${s.port}/Main`, path: path.join(ROOT, s.project), log: s.log, ...(up ? {} : { lastLog: tail(s.log, 8) }), next: up ? "call vicuna-mcp share_port with this port to give the user a tailnet URL" : "studio_start to launch" };
}

async function studioStop() {
  const st = readState();
  if (st.studio && alive(st.studio.pid)) {
    kill(st.studio.pid);
    // SIGTERM is asynchronous: give it a few seconds, then escalate. If the
    // port is somehow still held afterwards, the next start picks another
    // port instead of failing.
    for (let i = 0; i < 50 && await ping(st.studio.port); i++) await sleep(100);
    if (await ping(st.studio.port)) {
      kill(st.studio.pid, "SIGKILL");
      for (let i = 0; i < 30 && await ping(st.studio.port); i++) await sleep(100);
    }
  }
  delete st.studio; writeState(st);
  return "stopped";
}

async function studioStart({ project }) {
  const d = requireProject(project);
  const cur = await studioStatus();
  if (cur.running && cur.project === project) { applyTheme(d); return cur; }
  await studioStop();
  const port = await pickPort();
  applyTheme(d);
  const log = path.join(d, "studio.log");
  const fd = fs.openSync(log, "w");
  const p = spawn(process.execPath, [cliJs(d), "studio", "--port", String(port), "--no-open"], { cwd: d, detached: true, stdio: ["ignore", fd, fd], env: runEnv({ BROWSER: "none" }), windowsHide: true });
  p.unref();
  writeState({ ...readState(), lastProject: project, studio: { pid: p.pid, port, project, log, started: new Date().toISOString() } });
  for (let i = 0; i < 60; i++) { await sleep(1000); if (await ping(port)) return studioStatus(); if (!alive(p.pid)) break; }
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

// Panel project switch: panels can't pass arguments to actions, so the panel
// writes its pick to plugin storage (`switchTo` in <plugin dir>/data.json) and
// presses the argument-less `switch` action. Remotion's studio serves one
// project (its cwd), so switching restarts it on the picked project.
function pluginDataFiles() {
  const out = [];
  if (BUNDLED) out.push(path.join(path.dirname(path.dirname(process.execPath)), "data.json"));
  out.push(path.join(process.env.VICUNA_PLUGINS_DIR || path.join(os.homedir(), "vicuna", "plugins"), "remotion", "data.json"));
  return out;
}
async function studioSwitch() {
  let project;
  for (const f of pluginDataFiles()) {
    try { const v = JSON.parse(fs.readFileSync(f, "utf8")).switchTo; if (typeof v === "string") { project = v; break; } } catch {}
  }
  if (!project) throw new Error("no project picked; use studio_start(project)");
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
  applyTheme(d);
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
  studio_switch: { d: "Panel button: start/switch the studio to the project picked in the Remotion panel. Agents should use studio_start(project).", s: { type: "object", properties: {} }, f: studioSwitch },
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
// Vicuna respawns this server when its settings change: retheme a running studio now.
{ const s = readState().studio; if (s?.project && alive(s.pid)) applyTheme(path.join(ROOT, s.project)); }

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) { try { handle(JSON.parse(line)); } catch {} } } });
