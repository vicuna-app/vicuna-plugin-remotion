// template/ -> template.json (relative path -> file text), embedded by the server.
import fs from "node:fs";
import path from "node:path";
const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "template");
const out = {};
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (["node_modules", "out", "bun.lock"].includes(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f);
    else out[path.relative(root, f).split(path.sep).join("/")] = fs.readFileSync(f, "utf8");
  }
})(root);
fs.writeFileSync(path.join(root, "..", "template.json"), JSON.stringify(out, null, 1) + "\n");
console.log(`template.json: ${Object.keys(out).length} files`);
