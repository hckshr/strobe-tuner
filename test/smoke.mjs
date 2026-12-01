// Browser smoke test: serves the built worker locally and drives headless Chrome (fake mic device).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const built = spawnSync(process.execPath, ["build.js"], { cwd: root, encoding: "utf8" });
if (built.status !== 0) { console.error(built.stderr); process.exit(1); }
const worker = (await import("../worker.js")).default;
const chrome = ["/usr/local/bin/google-chrome", "/usr/bin/google-chrome"].find((p) => fs.existsSync(p));
if (!chrome) { console.error("google-chrome not found"); process.exit(1); }
const server = http.createServer(async (req, res) => {
  const r = await worker.fetch(new Request("http://127.0.0.1" + req.url, { method: req.method }));
  res.statusCode = r.status; r.headers.forEach((v, k) => res.setHeader(k, v)); res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = "http://127.0.0.1:" + server.address().port + "/";
const shots = process.env.SHOTS || path.join(root, "test");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
async function shot(page, name, full) { await page.evaluate(() => window.scrollTo(0, 0)); await sleep(150); await page.screenshot({ path: path.join(shots, name + ".png"), fullPage: !!full }); }
const ok = (name, cond, info = "") => { results.push([name, !!cond, info]); console.log((cond ? "PASS " : "FAIL ") + name + (info ? " — " + info : "")); };

async function run(label, args, fn, viewport = { width: 390, height: 844 }) {
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args });
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(url);
  await fn(page);
  ok(label + ": no console/page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
}
const st = (page) => page.evaluate(() => { const s = window.__tuner.state; return { name: s.info && s.info.name, oct: s.info && s.info.octave, cents: s.info && s.info.cents, active: s.tracking.active, locked: s.locked, phases: s.phases, mic: s.micActive, tone: s.toneOn }; });

// Poll until the predicate holds (headless Chrome's audio clock can take a second or two to start).
async function settle(page, pred, ms = 6000) {
  const t0 = Date.now(); let s = await st(page);
  while (Date.now() - t0 < ms && !pred(s)) { await sleep(100); s = await st(page); }
  return s;
}
await run("test tone", ["--autoplay-policy=no-user-gesture-required"], async (page) => {
  ok("start overlay visible before tap", await page.isVisible("#startBtn"));
  await shot(page, "shot-start");
  await page.click("#startTone");
  let s = await settle(page, (x) => x.active && Math.abs(x.cents - 10) < 0.2);
  ok("test tone detected as E2", s.active && s.name === "E" && s.oct === 2, JSON.stringify({ n: s.name, o: s.oct }));
  ok("detune +10¢ read within 0.3¢", Math.abs(s.cents - 10) < 0.3, "cents=" + (s.cents && s.cents.toFixed(3)));
  const p1 = s.phases; await sleep(500); const p2 = (await st(page)).phases;
  const adv = ((p2[3] - p1[3] + 540) % 360) - 180;
  ok("wheel turns clockwise when sharp", adv > 5, "outer ring moved " + adv.toFixed(1) + "° in 0.5 s");
  await shot(page, "shot-sharp");
  await page.click('#detQ button[data-v="-7"]'); s = await settle(page, (x) => x.active && Math.abs(x.cents + 7) < 0.3);
  ok("−7¢ read within 0.3¢", Math.abs(s.cents + 7) < 0.3, "cents=" + s.cents.toFixed(3));
  const q1 = s.phases; await sleep(500); const q2 = (await st(page)).phases;
  ok("wheel turns counter-clockwise when flat", (((q2[3] - q1[3] + 540) % 360) - 180) < -3);
  await page.click('#detQ button[data-v="0"]'); s = await settle(page, (x) => x.locked && Math.abs(x.cents) < 0.1);
  ok("0¢ → locked, within 0.2¢", s.locked && Math.abs(s.cents) < 0.2, "cents=" + s.cents.toFixed(3));
  const r1 = s.phases; await sleep(500); const r2 = (await st(page)).phases;
  ok("wheel is standing still when in tune", r2.every((v, i) => Math.abs(v - r1[i]) < 1.0), JSON.stringify(r2.map((v, i) => +(v - r1[i]).toFixed(2))));
  await shot(page, "shot-locked");
  // sweetened GTR: equal-tempered E2 tone should read +2.3¢
  await page.evaluate(() => document.querySelectorAll("#presets button")[1].click()); s = await settle(page, (x) => x.active && Math.abs(x.cents - 2.3) < 0.3);
  ok("GTR sweetened: equal E2 reads +2.3¢", Math.abs(s.cents - 2.3) < 0.3, "cents=" + s.cents.toFixed(3));
  await shot(page, "shot-gtr", true);
  await page.evaluate(() => document.querySelectorAll("#presets button")[0].click());
  // A4 calibration
  await page.fill("#a4s", "432"); s = await settle(page, (x) => x.active && Math.abs(x.cents) < 0.4);
  ok("A4=432: tone and tuner share the reference, still reads E2 at 0¢", s.name === "E" && Math.abs(s.cents) < 0.4, "cents=" + s.cents.toFixed(3));
  // bar mode + themes
  await page.click('#segMode button[data-v="bar"]'); await page.click('#themes button[data-v="blue"]'); await sleep(600);
  await shot(page, "shot-bar-blue");
  await page.click('#segMode button[data-v="wheel"]'); await page.click('#themes button[data-v="emerald"]'); await sleep(300);
  await page.click('#themes button[data-v="white"]'); await sleep(300);
  await shot(page, "shot-white");
});

await run("fake microphone", ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"], async (page) => {
  await page.click("#startBtn");
  const s = await settle(page, (x) => x.mic); ok("mic started", s.mic);
  const set = await page.evaluate(() => window.__tuner.engine.stream.getAudioTracks()[0].getSettings());
  ok("raw mic constraints applied (no echo cancel / NS / AGC)", set.echoCancellation === false && set.noiseSuppression === false && set.autoGainControl === false, JSON.stringify({ e: set.echoCancellation, n: set.noiseSuppression, a: set.autoGainControl }));
  ok("status pill says Mic on", /Mic on/.test(await page.textContent("#stText")));
});

await run("denied microphone", ["--deny-permission-prompts"], async (page) => {
  await page.click("#startBtn"); await sleep(1200);
  const vis = await page.isVisible("#msg"); const txt = vis ? await page.textContent("#msg") : "";
  ok("clear error shown when mic is blocked", vis && /blocked|busy|No microphone|couldn/i.test(txt), txt.slice(0, 80));
  await shot(page, "shot-denied");
});

await run("desktop layout", ["--autoplay-policy=no-user-gesture-required"], async (page) => {
  await page.click("#startTone");
  ok("desktop: tone tracked", (await settle(page, (x) => x.active && Math.abs(x.cents - 10) < 0.5)).active);
  await shot(page, "shot-desktop");
}, { width: 1280, height: 820 });

server.close();
const failed = results.filter((r) => !r[1]);
console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed`);
process.exit(failed.length ? 1 : 0);
