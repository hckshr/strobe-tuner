// Synthetic waveform helpers shared by the tests.
export const hzFor = (base, cents) => base * Math.pow(2, cents / 1200);
export function synth(freq, sr, seconds, { harmonics = [1], noise = 0, amp = 0.5, decay = 0, seed = 7, phase = 0.3 } = {}) {
  const n = Math.round(sr * seconds), x = new Float32Array(n);
  let s = seed; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; };
  const norm = harmonics.reduce((p, h) => Math.max(p, Math.abs(h)), 0) || 1;
  const tot = harmonics.reduce((p, h) => p + Math.abs(h), 0);
  for (let i = 0; i < n; i++) {
    const t = i / sr; let v = 0;
    for (let k = 0; k < harmonics.length; k++) v += harmonics[k] * Math.sin(2 * Math.PI * freq * (k + 1) * t + phase * (k + 1));
    x[i] = amp * (v / tot * (harmonics.length > 1 ? 1.6 : 1)) * Math.exp(-decay * t) + noise * rnd();
  }
  return x;
}
export const centsErr = (f, ref) => 1200 * Math.log2(f / ref);

// A plucked string: pick click, stiff-string partials, faster decay on higher partials,
// steady mic noise, then (if the caller appends it) silence. `amp` scales the string
// and the pick; `noise` is absolute, like a room that does not get quieter when you play softer.
export function pluck(freq, sr, seconds, opt = {}) {
  const harmonics = opt.harmonics || [0.42, 1, 0.74, 0.5, 0.32, 0.2, 0.12, 0.08];
  const B = opt.B == null ? 0.00012 : opt.B;
  const noise = opt.noise == null ? 0.0006 : opt.noise;
  const amp = opt.amp == null ? 0.1 : opt.amp;
  const decay = opt.decay == null ? 2.5 : opt.decay;
  const harmDecay = opt.harmDecay == null ? 0.9 : opt.harmDecay;
  const pickMs = opt.pickMs == null ? 9 : opt.pickMs;
  const pickAmp = opt.pickAmp == null ? 2.4 : opt.pickAmp;
  const seed = opt.seed == null ? 11 : opt.seed;
  const n = Math.round(sr * seconds);
  const x = new Float32Array(n);
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; };
  const pickN = Math.max(0, Math.round((sr * pickMs) / 1000));
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let v = 0;
    for (let k = 0; k < harmonics.length; k++) {
      const partial = k + 1;
      const fk = freq * partial * Math.sqrt(1 + B * partial * partial);
      const ak = harmonics[k] * Math.exp(-t * (decay + harmDecay * k));
      v += ak * Math.sin(2 * Math.PI * fk * t + 0.37 * partial);
    }
    const pick = i < pickN ? amp * pickAmp * (1 - i / pickN) ** 2 * rnd() : 0;
    x[i] = amp * v + pick + noise * rnd();
  }
  return x;
}
