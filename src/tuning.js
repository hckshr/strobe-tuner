// Note naming, A4 calibration, transpose (capo / drop) and sweetened-tuning offsets.
export const NAMES_SHARP = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
export const NAMES_FLAT = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];

// Offsets are cents from equal temperament, keyed by written pitch class (0 = C ... 11 = B), applied in every octave.
// GTR / DADGAD values match the Peterson StroboFlip offsets; Bass is the measured Peterson bass sweetener (E1 -4.3, A1 -1.6, D2 -1.6, G2 -0.8).
export const PRESETS = [
  { id: "chromatic", name: "Chromatic (Equal)", short: "Equal", strings: null, offsets: {}, flats: false,
    desc: "Equal temperament, any note. No offsets." },
  { id: "gtr", name: "GTR Sweetened", short: "GTR", strings: [40, 45, 50, 55, 59, 64], offsets: { 4: -2.3, 11: -2.1, 7: -0.4 }, flats: false,
    desc: "Standard EADGBE with Peterson-style GTR offsets: E −2.3¢, B −2.1¢, G −0.4¢, A and D 0.0¢." },
  { id: "dropd", name: "Drop D", short: "Drop D", strings: [38, 45, 50, 55, 59, 64], offsets: {}, flats: false,
    desc: "D A D G B E, equal temperament." },
  { id: "eb", name: "Half-Step Down (Eb)", short: "E♭", strings: [39, 44, 49, 54, 58, 63], offsets: {}, flats: true,
    desc: "E♭ A♭ D♭ G♭ B♭ E♭, equal temperament." },
  { id: "dadgad", name: "DADGAD", short: "DADGAD", strings: [38, 45, 50, 55, 57, 62], offsets: { 2: -0.6, 7: -1.2, 9: 1.1 }, flats: false,
    desc: "D A D G A D with Peterson-style DADGAD offsets: D −0.6¢, G −1.2¢, A +1.1¢." },
  { id: "openg", name: "Open G", short: "Open G", strings: [38, 43, 50, 55, 59, 62], offsets: {}, flats: false,
    desc: "D G D G B D, equal temperament." },
  { id: "bass", name: "Bass", short: "Bass", strings: [28, 33, 38, 43], offsets: { 4: -4.3, 9: -1.6, 2: -1.6, 7: -0.8 }, flats: false,
    desc: "4-string bass E A D G with measured Peterson bass offsets: E −4.3¢, A −1.6¢, D −1.6¢, G −0.8¢." },
];
export const A4_MIN = 430, A4_MAX = 450, A4_DEFAULT = 440;
export const TRANSPOSE_MIN = -6, TRANSPOSE_MAX = 5;

export function presetById(id) { return PRESETS.find((p) => p.id === id) || PRESETS[0]; }
export function noteFreq(midi, a4 = A4_DEFAULT) { return a4 * Math.pow(2, (midi - 69) / 12); }
export function centsBetween(f, ref) { return 1200 * Math.log2(f / ref); }
export function noteName(midi, flats) {
  const pc = ((midi % 12) + 12) % 12;
  return { name: (flats ? NAMES_FLAT : NAMES_SHARP)[pc], octave: Math.floor(midi / 12) - 1 };
}
export function offsetFor(preset, writtenMidi) {
  const pc = ((writtenMidi % 12) + 12) % 12;
  return preset.offsets[pc] || 0;
}
export function transposeLabel(t) {
  if (t === 0) return "Off";
  if (t > 0) return "Capo " + t;
  return t === -1 ? "Drop ♭1 (half step)" : "Drop ♭" + (-t);
}

// Analyse a detected frequency against a tuning.
//  cfg: { preset (object or id), a4, transpose }
// Written note = sounding note - transpose (capo/drop renames the pitches, like Peterson's DROP/KEY).
// Returns { name, octave, midi (written), soundMidi, cents (vs target incl. offset), targetHz, offset, stringIndex, stringNumber }
export function analyzeFrequency(freq, cfg) {
  const preset = typeof cfg.preset === "string" ? presetById(cfg.preset) : cfg.preset || PRESETS[0];
  const a4 = cfg.a4 || A4_DEFAULT, t = cfg.transpose || 0;
  const targetFor = (soundMidi) => {
    const off = offsetFor(preset, soundMidi - t);
    return { off, hz: noteFreq(soundMidi, a4) * Math.pow(2, off / 1200) };
  };
  const make = (soundMidi, stringIndex) => {
    const tg = targetFor(soundMidi), w = soundMidi - t, nm = noteName(w, preset.flats);
    return {
      name: nm.name, octave: nm.octave, midi: w, soundMidi, cents: centsBetween(freq, tg.hz), targetHz: tg.hz,
      offset: tg.off, stringIndex, stringNumber: stringIndex == null ? null : preset.strings.length - stringIndex,
    };
  };
  if (preset.strings) {
    let best = null;
    preset.strings.forEach((s, idx) => {
      for (let k = -3; k <= 3; k++) {
        const sm = s + t + 12 * k, c = Math.abs(centsBetween(freq, targetFor(sm).hz)), score = c + Math.abs(k) * 0.001; // ties go to the string's own octave
        if (!best || score < best.score) best = { c, score, sm, idx };
      }
    });
    if (best && best.c <= 80) return make(best.sm, best.idx);
  }
  const approx = Math.round(69 + 12 * Math.log2(freq / a4));
  let bestM = approx, bestC = Infinity;
  for (let m = approx - 1; m <= approx + 1; m++) {
    const c = Math.abs(centsBetween(freq, targetFor(m).hz));
    if (c < bestC) { bestC = c; bestM = m; }
  }
  return make(bestM, null);
}
