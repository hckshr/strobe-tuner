import test from "node:test";
import assert from "node:assert/strict";
import { RINGS, ringSpeed, advancePhases, DEG_PER_CENT, tuningCue } from "../src/strobe.js";
test("four concentric octave rings with speeds 1x/2x/4x/8x", () => { assert.deepEqual(RINGS.map((r) => r.mult), [1, 2, 4, 8]); });
test("rotation speed is directly proportional to cents (below the aliasing cap)", () => {
  for (const ring of RINGS) {
    const a = ringSpeed(2, ring), b = ringSpeed(4, ring);
    assert.ok(Math.abs(b - 2 * a) < 1e-9, "linear");
    assert.ok(Math.abs(ringSpeed(1, ring) - DEG_PER_CENT * ring.mult) < 1e-9);
  }
});
test("sharp = clockwise (+), flat = counter-clockwise (−), in tune = standing still", () => {
  for (const ring of RINGS) { assert.ok(ringSpeed(5, ring) > 0); assert.ok(ringSpeed(-5, ring) < 0); assert.equal(ringSpeed(0, ring), 0); }
  const p = [10, 20, 30, 40], before = p.slice();
  advancePhases(p, 0, 1); assert.deepEqual(p, before);
  const up = [0, 0, 0, 0]; advancePhases(up, 5, 0.1); assert.ok(up.every((x) => x > 0 && x < 180));
  const dn = [0, 0, 0, 0]; advancePhases(dn, -5, 0.1); assert.ok(dn.every((x) => x > 180)); // wrapped negative angle
});
test("speed never exceeds half a band per 60 fps frame (no wagon-wheel flips)", () => {
  for (const ring of RINGS) assert.ok(Math.abs(ringSpeed(500, ring)) / 60 <= 0.5 * 360 / ring.bands);
});
test("outer ring resolves 1¢: moves a visible fraction of a band in one second", () => {
  const outer = RINGS[3]; assert.ok(ringSpeed(1, outer) / (360 / outer.bands) > 1 / 3);
});
test("sharp / flat / in-tune cue is unambiguous", () => {
  assert.equal(tuningCue(8, false).kind, "sharp"); assert.match(tuningCue(8, false).text, /SHARP/);
  assert.equal(tuningCue(-4, false).kind, "flat"); assert.match(tuningCue(-4, false).text, /FLAT/);
  assert.equal(tuningCue(0, false).kind, "in"); assert.match(tuningCue(0.05, false).text, /IN TUNE/);
  assert.equal(tuningCue(0.4, true).kind, "in");
  assert.notEqual(tuningCue(3, false).text, tuningCue(-3, false).text);
});
