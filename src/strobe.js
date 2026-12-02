// Strobe geometry. Each ring drifts at a speed proportional to the cents error:
// positive (sharp) = clockwise, negative (flat) = counter-clockwise, zero = standing still.
// Outer rings are the "higher octave" rings: same pattern, faster drift, so they resolve smaller errors.
export const RINGS = [
  { mult: 1, bands: 10 },
  { mult: 2, bands: 16 },
  { mult: 4, bands: 24 },
  { mult: 8, bands: 36 },
];
export const DEG_PER_CENT = 2.4; // degrees per second per cent, for the 1x ring
export function ringSpeed(cents, ring) {
  const period = 360 / ring.bands;
  const maxSpeed = 0.45 * period * 60; // stay under half a band per 60 fps frame so the direction never flips visually
  const s = DEG_PER_CENT * ring.mult * cents;
  return Math.max(-maxSpeed, Math.min(maxSpeed, s));
}
export function advancePhases(phases, cents, dt) {
  for (let i = 0; i < RINGS.length; i++) {
    phases[i] = (phases[i] + ringSpeed(cents, RINGS[i]) * dt) % 360;
    if (phases[i] < 0) phases[i] += 360;
  }
  return phases;
}

// Glance cue. The wheel direction is the fine read; this is the split-second one.
// kind "sharp" rotates clockwise, "flat" counter-clockwise, "in" is standing still.
export function tuningCue(cents, locked) {
  if (locked || !(Math.abs(cents) >= 0.15)) return { kind: "in", text: "IN TUNE", mark: "" };
  if (cents > 0) return { kind: "sharp", text: "▲ SHARP", mark: "▲ " };
  return { kind: "flat", text: "▼ FLAT", mark: "▼ " };
}
