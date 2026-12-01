import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
test("index.html is built, self-contained and exports are stripped", () => {
  assert.ok(html.startsWith("<!DOCTYPE html>")); assert.ok(!/^\s*export\s/m.test(html)); assert.ok(!html.includes("/*JS*/") && !html.includes("/*CSS*/"));
  assert.ok(html.includes("echoCancellation: false") && html.includes("noiseSuppression: false") && html.includes("autoGainControl: false"));
});
test("inlined script parses with zero syntax errors", () => {
  const m = html.match(/<script>([\s\S]*)<\/script>/); assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: "bundle.js" }));
});
test("worker serves the app: 200 GET/HEAD /, 404 elsewhere, 405 POST", async () => {
  const w = (await import("../worker.js?" + Date.now())).default;
  let r = await w.fetch(new Request("https://x.test/")); assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /text\/html/);
  assert.equal(r.headers.get("permissions-policy"), "microphone=(self)"); assert.equal(await r.text(), html);
  r = await w.fetch(new Request("https://x.test/", { method: "HEAD" })); assert.equal(r.status, 200);
  r = await w.fetch(new Request("https://x.test/nope")); assert.equal(r.status, 404);
  r = await w.fetch(new Request("https://x.test/", { method: "POST" })); assert.equal(r.status, 405);
});
