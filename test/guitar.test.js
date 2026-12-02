// A plucked string through a mic: pick click, inharmonic partials, a long quiet tail, then silence.
// The tuner has to lock quickly, stay on that note while it decays past the old −48 dB gate,
// report the right sharp/flat sign, and keep the last reading up after the signal is gone.
import test from "node:test";
import assert from "node:assert/strict";
import { PitchDetector } from "../src/pitch.js";
import { Tracker } from "../src/tracker.js";
import { analyzeFrequency } from "../src/tuning.js";
import { hzFor, centsErr, pluck } from "./gen.js";

function rmsOf(x) {
  let m = 0;
  for (let i = 0; i < x.length; i++) m += x[i];
  m /= x.length;
  let e = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i] - m; e += v * v; }
  return Math.sqrt(e / x.length);
}

function follow(freq, sr, opt) {
  const noteDur = opt.seconds ?? 2.15;
  const leadSec = 0.4, tailSec = 2.7;
  const note = pluck(freq, sr, noteDur, opt);
  const leadN = Math.round(sr * leadSec), tailN = Math.round(sr * tailSec);
  const buf = new Float32Array(leadN + note.length + tailN);
  let s = (opt.seed ?? 11) + 99;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; };
  const nn = opt.noise == null ? 0.0006 : opt.noise;
  for (let i = 0; i < leadN; i++) buf[i] = nn * rnd();
  buf.set(note, leadN);
  for (let i = 0; i < tailN; i++) buf[leadN + note.length + i] = nn * 0.85 * rnd();
  const det = new PitchDetector(sr);
  const tr = new Tracker();
  const hop = Math.round(sr * 0.028);
  const win = det.bufferSize;
  const trueInfo = analyzeFrequency(freq, { preset: "chromatic", a4: 440 });
  const frames = [];
  for (let end = win; end <= buf.length; end += hop) {
    const slice = buf.subarray(end - win, end);
    const raw = det.detect(slice, tr.hintFreq);
    const st = tr.update(raw, (end / sr) * 1000);
    const t = (end - leadN) / sr;
    let info = null;
    if (st.active) info = analyzeFrequency(st.freq, { preset: "chromatic", a4: 440 });
    frames.push({
      t, st, info, raw: raw && raw.freq, rms: det.lastRms,
      recent: rmsOf(slice.subarray(slice.length - Math.min(slice.length, 2048))),
    });
  }
  return { frames, trueInfo, noteDur };
}

function assertPluck(label, freq, opt) {
  const sr = opt.sr || 48000;
  const { frames, trueInfo, noteDur } = follow(freq, sr, opt);
  const during = frames.filter((f) => f.t >= 0 && f.t <= noteDur);
  const lock = during.find((f) => f.st.active && !f.st.held && f.info && f.info.name === trueInfo.name && f.info.octave === trueInfo.octave && Math.abs(f.info.cents - trueInfo.cents) < 8);
  assert.ok(lock, label + ": never locked onto " + trueInfo.name + trueInfo.octave);
  assert.ok(lock.t <= 0.18, label + `: lock at ${lock.t.toFixed(3)}s, want ≤ 0.18s`);

  const settled = during.filter((f) => f.t >= 0.26 && f.t <= noteDur - 0.08);
  let inactive = 0, heldRun = 0, worst = 0, wrongSign = 0, liveBelowOld = 0, checked = 0;
  for (const f of settled) {
    if (!f.st.active) { inactive++; heldRun = 0; continue; }
    if (f.st.held) { heldRun++; if (heldRun > 4 && f.recent > 0.002) inactive++; continue; }
    heldRun = 0;
    checked++;
    const err = f.info.cents - trueInfo.cents;
    worst = Math.max(worst, Math.abs(err));
    if (f.info.name !== trueInfo.name || f.info.octave !== trueInfo.octave) inactive++;
    if (Math.abs(trueInfo.cents) >= 4 && Math.sign(f.info.cents) !== Math.sign(trueInfo.cents) && Math.abs(f.info.cents) > 1.2) wrongSign++;
    if (f.rms < 0.0035 && Math.abs(err) < 2.5 && Math.sign(f.info.cents) === Math.sign(trueInfo.cents)) liveBelowOld++;
  }
  console.log(`  ${label}: lock ${lock.t.toFixed(3)}s, worst ${worst.toFixed(2)}¢, below-old-gate frames ${liveBelowOld}, inactive ${inactive}, wrong-sign ${wrongSign}`);
  assert.equal(inactive, 0, label + ": dropped the note while it was still ringing");
  assert.equal(wrongSign, 0, label + ": sharp/flat sign flipped");
  assert.ok(checked > 10, label + ": not enough live frames");
  assert.ok(worst < 2.2, label + `: cents error ${worst.toFixed(2)}`);
  assert.ok(liveBelowOld >= 3, label + ": gave up before the tail crossed the old −48 dB gate");

  // The usable tone can die before the buffer ends. Time the hold from the last live frame.
  const lastLive = frames.filter((f) => f.t > 0.2 && f.st.active && !f.st.held && f.info && Math.abs(f.info.cents - trueInfo.cents) < 2.5).at(-1);
  assert.ok(lastLive, label + ": no settled live frame");
  console.log(`  ${label}: last live frame at ${lastLive.t.toFixed(2)}s, rms ${lastLive.rms.toFixed(5)}`);
  const at = (t) => frames.find((f) => f.t >= t);
  const held = at(lastLive.t + 0.22);
  assert.ok(held && held.st.active, label + ": last reading was cleared as soon as the tone dropped out");
  assert.equal(held.st.fade, 1, label + ": hold should stay at full strength briefly, fade=" + (held && held.st.fade));
  assert.equal(held.info.name, trueInfo.name);
  assert.equal(Math.sign(held.info.cents), Math.sign(trueInfo.cents));
  const fading = at(lastLive.t + 1.05);
  assert.ok(fading && fading.st.active && fading.st.fade < 0.98 && fading.st.fade > 0.4, label + ": expected a readable fade, fade=" + (fading && fading.st.fade));
  assert.equal(fading.info.name, trueInfo.name);
  assert.equal(Math.sign(fading.info.cents), Math.sign(trueInfo.cents));
  const gone = at(lastLive.t + 2.15);
  assert.ok(gone && !gone.st.active, label + ": held the reading forever");
}

test("decaying guitar plucks: fast lock, deep tail, correct sharp/flat, fade after silence", () => {
  assertPluck("E2 +8¢", hzFor(82.4069, 8), { amp: 0.09, decay: 2.3, noise: 0.00045, B: 0.0001, seed: 3 });
  assertPluck("E2 −6¢ quiet mic", hzFor(82.4069, -6), { amp: 0.02, decay: 2.1, noise: 0.0004, B: 0.00012, seed: 5 });
  assertPluck("A2 +5¢ weak fundamental", hzFor(110, 5), {
    amp: 0.08, decay: 2.4, noise: 0.00045, B: 0.00015, seed: 8,
    harmonics: [0.2, 1, 0.82, 0.55, 0.34, 0.2, 0.12],
  });
  assertPluck("G3 −9¢", hzFor(195.998, -9), { amp: 0.06, decay: 2.6, noise: 0.0004, B: 0.00028, seed: 9 });
  assertPluck("E4 +6¢", hzFor(329.628, 6), { amp: 0.05, decay: 3.1, noise: 0.00035, B: 0.00045, seed: 4, sr: 44100 });
  assertPluck("E1 −4¢", hzFor(41.2034, -4), {
    amp: 0.07, decay: 1.8, noise: 0.0005, B: 0.00005, seed: 6,
    harmonics: [0.28, 1, 0.8, 0.5, 0.3, 0.18],
  });
});
