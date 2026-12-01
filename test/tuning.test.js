import test from "node:test";
import assert from "node:assert/strict";
import { analyzeFrequency, noteFreq, presetById, PRESETS, centsBetween, noteName, offsetFor, transposeLabel } from "../src/tuning.js";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ""} expected ${b} ± ${tol}, got ${a}`);
const E2 = noteFreq(40);

test("A4 = 440 reference and equal-tempered frequencies", () => {
  near(noteFreq(69), 440, 1e-9); near(noteFreq(40), 82.4069, 1e-3); near(noteFreq(45), 110, 1e-9); near(noteFreq(28), 41.2034, 1e-3);
});
test("chromatic: names, octaves and cents", () => {
  let r = analyzeFrequency(440, { preset: "chromatic", a4: 440 });
  assert.equal(r.name, "A"); assert.equal(r.octave, 4); near(r.cents, 0, 1e-9);
  r = analyzeFrequency(noteFreq(40) * Math.pow(2, 10 / 1200), { preset: "chromatic", a4: 440 });
  assert.equal(r.name, "E"); assert.equal(r.octave, 2); near(r.cents, 10, 1e-6);
  r = analyzeFrequency(noteFreq(40) * Math.pow(2, -7 / 1200), { preset: "chromatic", a4: 440 });
  near(r.cents, -7, 1e-6);
  r = analyzeFrequency(noteFreq(61), { preset: "chromatic" }); assert.equal(r.name, "C♯"); assert.equal(r.octave, 4);
});
test("A4 calibration moves the targets (430–450 Hz)", () => {
  for (const a4 of [430, 432, 435, 442, 450]) {
    const r = analyzeFrequency(a4, { preset: "chromatic", a4 });
    assert.equal(r.name, "A"); near(r.cents, 0, 1e-9); near(r.targetHz, a4, 1e-9);
  }
  const r = analyzeFrequency(440, { preset: "chromatic", a4: 432 }); near(r.cents, 1200 * Math.log2(440 / 432), 1e-9);
});
test("GTR sweetened: E2 offset −2.3¢, B −2.1¢, G −0.4¢, A/D 0", () => {
  const p = presetById("gtr");
  near(offsetFor(p, 40), -2.3, 0); near(offsetFor(p, 64), -2.3, 0); near(offsetFor(p, 59), -2.1, 0); near(offsetFor(p, 55), -0.4, 0); near(offsetFor(p, 45), 0, 0); near(offsetFor(p, 50), 0, 0);
  // equal-tempered E2 reads +2.3¢ sharp of the sweetened target
  let r = analyzeFrequency(E2, { preset: "gtr" }); near(r.cents, 2.3, 1e-6); near(r.offset, -2.3, 0);
  near(r.targetHz, E2 * Math.pow(2, -2.3 / 1200), 1e-9); assert.equal(r.stringNumber, 6);
  // a note tuned exactly to the sweetened target reads dead on
  r = analyzeFrequency(E2 * Math.pow(2, -2.3 / 1200), { preset: "gtr" }); near(r.cents, 0, 1e-9);
  // high E (string 1) and B
  r = analyzeFrequency(noteFreq(64) * Math.pow(2, -2.3 / 1200), { preset: "gtr" }); near(r.cents, 0, 1e-9); assert.equal(r.stringNumber, 1);
  r = analyzeFrequency(noteFreq(59) * Math.pow(2, -2.1 / 1200), { preset: "gtr" }); near(r.cents, 0, 1e-9); assert.equal(r.stringNumber, 2);
  // chromatic never applies offsets
  r = analyzeFrequency(E2, { preset: "chromatic" }); near(r.cents, 0, 1e-9); near(r.offset, 0, 0);
});
test("GTR offsets also apply to octave harmonics of the string (12th fret)", () => {
  const r = analyzeFrequency(noteFreq(52) * Math.pow(2, -2.3 / 1200), { preset: "gtr" }); assert.equal(r.name, "E"); assert.equal(r.octave, 3); near(r.cents, 0, 1e-9);
});
test("Drop D: low string is D2 = 73.42 Hz; open E reads as string 1", () => {
  let r = analyzeFrequency(noteFreq(38), { preset: "dropd" }); assert.equal(r.name, "D"); assert.equal(r.octave, 2); assert.equal(r.stringNumber, 6); near(r.targetHz, 73.4162, 1e-3); near(r.cents, 0, 1e-9);
  r = analyzeFrequency(noteFreq(64), { preset: "dropd" }); assert.equal(r.stringNumber, 1);
});
test("Half-step down (Eb): flat names, E♭2 = 77.78 Hz", () => {
  const r = analyzeFrequency(noteFreq(39), { preset: "eb" });
  assert.equal(r.name, "E♭"); assert.equal(r.octave, 2); assert.equal(r.stringNumber, 6); near(r.targetHz, 77.7817, 1e-3); near(r.cents, 0, 1e-9);
  assert.equal(analyzeFrequency(noteFreq(44), { preset: "eb" }).name, "A♭");
  assert.equal(analyzeFrequency(noteFreq(58), { preset: "eb" }).name, "B♭");
});
test("DADGAD: offsets D −0.6¢, G −1.2¢, A +1.1¢ and strings D A D G A D", () => {
  const p = presetById("dadgad");
  assert.deepEqual(p.strings.map((m) => noteName(m, false).name), ["D", "A", "D", "G", "A", "D"]);
  near(offsetFor(p, 38), -0.6, 0); near(offsetFor(p, 55), -1.2, 0); near(offsetFor(p, 45), 1.1, 0);
  const r = analyzeFrequency(noteFreq(45), { preset: "dadgad" }); near(r.cents, -1.1, 1e-6); near(r.offset, 1.1, 0);
});
test("Open G: D G D G B D", () => {
  const p = presetById("openg"); assert.deepEqual(p.strings.map((m) => noteName(m, false).name), ["D", "G", "D", "G", "B", "D"]);
  const r = analyzeFrequency(noteFreq(43), { preset: "openg" }); assert.equal(r.name, "G"); assert.equal(r.octave, 2); assert.equal(r.stringNumber, 5);
});
test("Bass: E1 = 41.20 Hz is string 4 with the −4.3¢ offset", () => {
  const r = analyzeFrequency(noteFreq(28) * Math.pow(2, -4.3 / 1200), { preset: "bass" });
  assert.equal(r.name, "E"); assert.equal(r.octave, 1); assert.equal(r.stringNumber, 4); near(r.cents, 0, 1e-9); near(r.offset, -4.3, 0);
});
test("fallback to chromatic when the note is far from any string", () => {
  const r = analyzeFrequency(noteFreq(49), { preset: "dropd" }); // C♯3 is 100¢ from D3, beyond the 80¢ string-lock window
  assert.equal(r.stringIndex, null); assert.equal(r.name, "C♯"); near(r.cents, 0, 1e-9);
});
test("transpose renames the pitch: capo 2 on open E sounds F♯ but shows E; drop ♭1 shows E for E♭", () => {
  let r = analyzeFrequency(noteFreq(42), { preset: "chromatic", transpose: 2 }); assert.equal(r.name, "E"); assert.equal(r.octave, 2); near(r.cents, 0, 1e-9);
  r = analyzeFrequency(noteFreq(39), { preset: "chromatic", transpose: -1 }); assert.equal(r.name, "E"); near(r.cents, 0, 1e-9);
  // sweetened offsets follow the written note: capo 2 GTR, open E string (sounds F#2) still gets −2.3¢
  r = analyzeFrequency(noteFreq(42) * Math.pow(2, -2.3 / 1200), { preset: "gtr", transpose: 2 }); assert.equal(r.name, "E"); assert.equal(r.stringNumber, 6); near(r.cents, 0, 1e-9);
  // extremes
  for (const t of [-6, 5]) { const x = analyzeFrequency(noteFreq(40 + t), { preset: "chromatic", transpose: t }); assert.equal(x.name, "E"); near(x.cents, 0, 1e-9); }
  assert.equal(transposeLabel(0), "Off"); assert.equal(transposeLabel(2), "Capo 2"); assert.equal(transposeLabel(-1), "Drop ♭1 (half step)"); assert.equal(transposeLabel(-2), "Drop ♭2");
});
test("preset list contains every required mode", () => {
  assert.deepEqual(PRESETS.map((p) => p.id), ["chromatic", "gtr", "dropd", "eb", "dadgad", "openg", "bass"]);
});
test("cents math sanity", () => { near(centsBetween(880, 440), 1200, 1e-9); near(centsBetween(440 * Math.pow(2, 1 / 1200), 440), 1, 1e-9); });
