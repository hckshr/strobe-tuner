// Inline src/* into index.html, then wrap into worker.js (served by Cloudflare Workers).
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.dirname(fileURLToPath(import.meta.url));
const rd = (file) => fs.readFileSync(path.join(root, "src", file), "utf8");
const stripExports = (src) => src.replace(/^\s*export\s+\{[^}]*\}\s*;?\s*$/gm, "").replace(/^\s*export\s+(?:default\s+)?/gm, "");

const nameMatch = rd("config.js").match(/name:\s*"([^"]+)"/);
if (!nameMatch) { console.error("APP_CONFIG.name is missing from src/config.js"); process.exit(1); }
const appName = nameMatch[1];

const js = ["config.js", "pitch.js", "tracker.js", "tuning.js", "strobe.js", "audio.js", "ui.js"]
  .map((f) => stripExports(rd(f)))
  .join("\n;\n")
  .replace(/<\/script/gi, "<\\/script");

let html = rd("index.template.html");
html = html.replaceAll("/*APP_NAME*/", () => appName);
html = html.replace("/*CSS*/", () => rd("style.css"));
html = html.replace("/*JS*/", () => js);
fs.writeFileSync(path.join(root, "index.html"), html);

const worker = `const HTML = ${JSON.stringify(html)};
const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "public, max-age=120",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "microphone=(self)"
};
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const read = request.method === "GET" || request.method === "HEAD";
    if (read && (url.pathname === "/" || url.pathname === "/index.html")) {
      return new Response(request.method === "HEAD" ? null : HTML, { headers: HEADERS });
    }
    if (read) return new Response("Not found", { status: 404 });
    return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
};
`;
fs.writeFileSync(path.join(root, "worker.js"), worker);
console.log("built index.html", html.length, "bytes; worker.js", worker.length, "bytes");
