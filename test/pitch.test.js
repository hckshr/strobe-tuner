import test from "node:test";
import assert from "node:assert/strict";
import { PitchDetector } from "../src/pitch.js";
import { synth, hzFor, centsErr } from "./gen.js";

const BASES = { E2: 82.4069, A2: 110, A4: 440 };
const rates = [44100, 48000];
const worst = { pure: 0, harm: 0 };

for (const sr of rates) {
  for (const [name, base] of Object.entries(BASES)) {
    for (const cents of [0, 10, -7]) {
      test(`${name} ${cents >= 0 ? "+" : ""}${cents}¢ pure sine @${sr} Hz`, () => {
        const f = hzFor(base, cents);
        const det = new PitchDetector(sr), buf = synth(f, sr, 0.5);
        const r = det.detect(buf.subarray(buf.length - det.bufferSize));
        assert.ok(r, "no pitch found");
        const err = centsErr(r.freq, f); worst.pure = Math.max(worst.pure, Math.abs(err));
        console.log(`  ${name} ${String(cents).padStart(3)}¢ @${sr}: ${r.freq.toFixed(4)} Hz (true ${f.toFixed(4)}), error ${err.toFixed(4)}¢, clarity ${r.clarity.toFixed(3)}`);
        assert.ok(Math.abs(err) < 0.1, `error ${err}¢ too large`);
      });
    }
  }
}

test("range: low bass E1 (41.2 Hz) through G6 (1568 Hz), sine", () => {
  for (const f of [41.2034, 55, 98, 164.81, 261.63, 659.26, 987.77, 1318.51, 1567.98]) {
    for (const sr of rates) {
      const det = new PitchDetector(sr), buf = synth(f, sr, 0.6);
      const r = det.detect(buf.subarray(buf.length - det.bufferSize));
      assert.ok(r, `no pitch at ${f}`);
      const err = centsErr(r.freq, f);
      console.log(`  ${f.toFixed(2)} Hz @${sr}: error ${err.toFixed(4)}¢`);
      assert.ok(Math.abs(err) < 0.2, `${f} Hz @${sr}: error ${err}¢`);
    }
  }
});

test("guitar-like tone with a weak fundamental (strong 2nd/3rd harmonics) keeps the right octave", () => {
  for (const [f, sr] of [[82.4069, 48000], [110, 44100], [41.2034, 48000], [329.63, 48000]]) {
    const det = new PitchDetector(sr), buf = synth(f, sr, 0.6, { harmonics: [0.35, 1, 0.8, 0.5, 0.3, 0.2], decay: 1.5 });
    const r = det.detect(buf.subarray(buf.length - det.bufferSize));
    assert.ok(r, `no pitch at ${f}`);
    const err = centsErr(r.freq, f); worst.harm = Math.max(worst.harm, Math.abs(err));
    console.log(`  harmonic ${f.toFixed(2)} Hz @${sr}: ${r.freq.toFixed(3)} Hz, error ${err.toFixed(3)}¢`);
    assert.ok(Math.abs(err) < 1.0, `octave/accuracy error ${err}¢`);
  }
});

test("detuned +10¢ and -7¢ guitar-like E2 are resolved to well under 0.5¢", () => {
  for (const c of [10, -7]) {
    const f = hzFor(82.4069, c), sr = 48000, det = new PitchDetector(sr);
    const buf = synth(f, sr, 0.6, { harmonics: [1, 0.7, 0.5, 0.3], noise: 0.003 });
    const r = det.detect(buf.subarray(buf.length - det.bufferSize));
    const err = centsErr(r.freq, f);
    console.log(`  E2 ${c}¢ + noise: error ${err.toFixed(3)}¢`);
    assert.ok(Math.abs(err) < 0.5);
  }
});

test("noisy input (SNR ~20 dB) stays within 1¢", () => {
  for (const f of [82.4069, 440]) {
    const sr = 48000, det = new PitchDetector(sr), buf = synth(f, sr, 0.5, { amp: 0.3, noise: 0.03 });
    const r = det.detect(buf.subarray(buf.length - det.bufferSize));
    assert.ok(r); const err = centsErr(r.freq, f);
    console.log(`  noisy ${f} Hz: error ${err.toFixed(3)}¢`);
    assert.ok(Math.abs(err) < 1);
  }
});

test("noise gate: silence and quiet hiss return null; white noise at loud level is rejected by clarity", () => {
  const sr = 48000, det = new PitchDetector(sr);
  assert.equal(det.detect(new Float32Array(det.bufferSize)), null);
  assert.equal(det.detect(synth(440, sr, 0.5, { amp: 0.0004 }).subarray(0, det.bufferSize)), null);
  const hiss = synth(1, sr, 0.5, { amp: 0, noise: 0.2 }).subarray(0, det.bufferSize);
  assert.equal(det.detect(hiss), null);
});

test("accuracy summary", () => {
  console.log(`  worst pure-sine error ${worst.pure.toFixed(4)}¢, worst weak-fundamental error ${worst.harm.toFixed(4)}¢`);
  assert.ok(worst.pure < 0.1);
});
