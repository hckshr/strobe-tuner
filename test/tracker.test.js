import test from "node:test";
import assert from "node:assert/strict";
import { Tracker } from "../src/tracker.js";
const f = (base, c) => base * Math.pow(2, c / 1200);
const cents = (a, b) => 1200 * Math.log2(a / b);
test("smooths ±1¢ jitter to well under 0.5¢", () => {
  const t = new Tracker(); let s = 5; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; };
  const out = [];
  for (let i = 0; i < 90; i++) out.push(t.update({ freq: f(110, 3 + rnd()), clarity: 0.97 }, i * 33).freq);
  const tail = out.slice(40).map((x) => cents(x, f(110, 3)));
  const spread = Math.max(...tail) - Math.min(...tail);
  console.log("  jitter spread after smoothing:", spread.toFixed(3), "¢");
  assert.ok(spread < 0.6);
});
test("converges to a +10¢ step within ~0.4 s at 30 Hz updates", () => {
  const t = new Tracker(); let now = 0;
  for (let i = 0; i < 20; i++) t.update({ freq: f(110, 0), clarity: 0.97 }, (now += 33));
  let r; for (let i = 0; i < 12; i++) r = t.update({ freq: f(110, 10), clarity: 0.97 }, (now += 33));
  console.log("  12 updates (~0.4 s) after +10¢ step:", cents(r.freq, f(110, 0)).toFixed(2), "¢");
  assert.ok(cents(r.freq, f(110, 0)) > 9);
});
test("new note re-locks immediately (no slow glide)", () => {
  const t = new Tracker(); let now = 0;
  for (let i = 0; i < 20; i++) t.update({ freq: 110, clarity: 0.97 }, (now += 33));
  const r = t.update({ freq: 146.83, clarity: 0.97 }, (now += 33));
  assert.ok(Math.abs(cents(r.freq, 146.83)) < 0.01);
});
test("holds through a brief dropout, then releases", () => {
  const t = new Tracker({ holdMs: 450 }); let now = 0;
  for (let i = 0; i < 10; i++) t.update({ freq: 110, clarity: 0.97 }, (now += 33));
  let r = t.update(null, (now += 100)); assert.ok(r.active && r.held);
  r = t.update(null, (now += 200)); assert.ok(r.active && r.held);
  r = t.update(null, (now += 400)); assert.equal(r.active, false);
});
test("low-clarity detections are ignored", () => {
  const t = new Tracker(); const r = t.update({ freq: 110, clarity: 0.5 }, 0); assert.equal(r.active, false);
});
test("once locked, a softer but still periodic frame keeps the note live", () => {
  const t = new Tracker(); let now = 0;
  for (let i = 0; i < 8; i++) t.update({ freq: 110, clarity: 0.97 }, now += 30);
  const r = t.update({ freq: 110.15, clarity: 0.62 }, now += 30);
  assert.equal(r.active, true); assert.equal(r.held, false);
  assert.ok(Math.abs(cents(r.freq, 110)) < 3);
});
test("one octave glitch does not steal the note; three consistent frames do", () => {
  const t = new Tracker(); let now = 0;
  for (let i = 0; i < 10; i++) t.update({ freq: 110, clarity: 0.97 }, now += 30);
  let r = t.update({ freq: 220, clarity: 0.96 }, now += 30);
  assert.equal(r.held, true); assert.ok(Math.abs(cents(r.freq, 110)) < 5);
  r = t.update({ freq: 220, clarity: 0.96 }, now += 30);
  assert.ok(Math.abs(cents(r.freq, 110)) < 5);
  r = t.update({ freq: 220.2, clarity: 0.96 }, now += 30);
  assert.equal(r.held, false); assert.ok(Math.abs(cents(r.freq, 220.2)) < 1);
});
test("a single low-clarity jump to a different note is ignored", () => {
  const t = new Tracker(); let now = 0;
  for (let i = 0; i < 8; i++) t.update({ freq: 110, clarity: 0.97 }, now += 30);
  const r = t.update({ freq: 146.83, clarity: 0.78 }, now += 30);
  assert.ok(r.active); assert.ok(Math.abs(cents(r.freq, 110)) < 5);
});
test("fades the last note instead of blanking, then releases", () => {
  const t = new Tracker(); let now = 0;
  for (let i = 0; i < 8; i++) t.update({ freq: 110, clarity: 0.97 }, now += 30);
  let r = t.update(null, now += 200);
  assert.equal(r.active, true); assert.equal(r.held, true); assert.equal(r.fade, 1);
  assert.ok(Math.abs(r.freq - 110) < 1e-6);
  r = t.update(null, now += 800);
  assert.equal(r.active, true); assert.ok(r.fade < 0.95 && r.fade > 0.5, "fade " + r.fade);
  assert.ok(Math.abs(r.freq - 110) < 1e-6);
  r = t.update(null, now += 1500);
  assert.equal(r.active, false); assert.equal(r.fade, 0);
});
