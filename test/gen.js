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
