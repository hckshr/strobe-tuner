// Pitch detection: McLeod Pitch Method (normalized square difference via FFT autocorrelation)
// + parabolic peak interpolation + a sinusoidal refinement of the fundamental for sub-cent precision.
const FFT_PLANS = new Map();
function fftPlan(n) {
  let p = FFT_PLANS.get(n);
  if (p) return p;
  const levels = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) { let r = 0, x = i; for (let b = 0; b < levels; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  p = { n, rev, cos, sin, re: new Float64Array(n), im: new Float64Array(n) };
  FFT_PLANS.set(n, p);
  return p;
}
function fftInPlace(re, im, plan, inverse) {
  const { n, rev, cos, sin } = plan;
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = i, k = 0; j < i + half; j++, k += step) {
        const wr = cos[k], wi = inverse ? sin[k] : -sin[k], l = j + half;
        const tr = re[l] * wr - im[l] * wi, ti = re[l] * wi + im[l] * wr;
        re[l] = re[j] - tr; im[l] = im[j] - ti; re[j] += tr; im[j] += ti;
      }
    }
  }
}
const HANN = new Map();
function hann(n) {
  let w = HANN.get(n);
  if (!w) { w = new Float64Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)); HANN.set(n, w); }
  return w;
}

// Refine the fundamental: maximise the Hann-windowed DFT power in +/-0.8% around f0 (golden-section search).
// Returns null when the fundamental is too weak/ambiguous, so the caller keeps the MPM estimate.
export function refineSinusoid(x, fs, f0) {
  const N = x.length, w = hann(N);
  let wsum = 0, msw = 0;
  for (let i = 0; i < N; i++) { wsum += w[i]; msw += w[i] * x[i] * x[i]; }
  msw /= wsum;
  const power = (f) => {
    const om = 2 * Math.PI * f / fs, cr = Math.cos(om), ci = Math.sin(om);
    let pr = 1, pi = 0, sr = 0, si = 0;
    for (let n = 0; n < N; n++) {
      const v = x[n] * w[n];
      sr += v * pr; si -= v * pi;
      const t = pr * cr - pi * ci; pi = pr * ci + pi * cr; pr = t;
    }
    return sr * sr + si * si;
  };
  let lo = f0 * 0.992, hi = f0 * 1.008;
  const g = 0.6180339887498949;
  let c = hi - g * (hi - lo), d = lo + g * (hi - lo), pc = power(c), pd = power(d);
  for (let it = 0; it < 20; it++) {
    if (pc > pd) { hi = d; d = c; pd = pc; c = hi - g * (hi - lo); pc = power(c); }
    else { lo = c; c = d; pc = pd; d = lo + g * (hi - lo); pd = power(d); }
  }
  const f = (lo + hi) / 2;
  if (f < f0 * 0.9925 || f > f0 * 1.0075) return null; // pinned to the edge: no real peak
  const a = 2 * Math.sqrt(power(f)) / wsum;
  const ratio = (a * a / 2) / (msw || 1e-30);
  if (!(ratio >= 0.05)) return null;
  return { freq: f, ratio };
}

export class PitchDetector {
  constructor(sampleRate, opts = {}) {
    this.fs = sampleRate;
    this.minFreq = opts.minFreq || 38;
    this.maxFreq = opts.maxFreq || 1700;
    this.gate = opts.gate == null ? 0.004 : opts.gate;     // RMS noise gate (full scale = 1.0)
    this.clarityMin = opts.clarityMin || 0.8;
    this.k = opts.k || 0.92;                                 // MPM peak-choice constant
    this.refine = opts.refine !== false;
    this.n1 = 2 ** Math.ceil(Math.log2(sampleRate * 0.07));  // 4096 at 44.1/48 kHz
    this.n2 = this.n1 * 2;                                   // longer window for the lowest strings
    this.bufferSize = this.n2;
    this.lastRms = 0;
  }
  detect(buf) {
    if (buf.length < this.n1) return null;
    let r = this._run(buf.subarray(buf.length - this.n1));
    if (buf.length >= this.n2 && (!r || r.freq < 95)) {
      const r2 = this._run(buf.subarray(buf.length - this.n2));
      if (r2) r = r2;
    }
    return r;
  }
  _run(x) {
    const N = x.length, fs = this.fs;
    let mean = 0; for (let i = 0; i < N; i++) mean += x[i]; mean /= N;
    const xs = new Float64Array(N); let e = 0;
    for (let i = 0; i < N; i++) { const v = x[i] - mean; xs[i] = v; e += v * v; }
    const rms = Math.sqrt(e / N);
    this.lastRms = rms;
    if (!(rms >= this.gate)) return null;
    const M = 2 * N, plan = fftPlan(M), re = plan.re, im = plan.im;
    re.fill(0); im.fill(0); re.set(xs);
    fftInPlace(re, im, plan, false);
    for (let i = 0; i < M; i++) { re[i] = re[i] * re[i] + im[i] * im[i]; im[i] = 0; }
    fftInPlace(re, im, plan, true);
    const tauMax = Math.min(Math.floor(fs / this.minFreq) + 2, N - 3);
    const tauMin = Math.max(2, Math.floor(fs / this.maxFreq) - 1);
    const nsdf = new Float64Array(tauMax + 2);
    let m = 2 * e;
    nsdf[0] = 1;
    for (let t = 1; t < nsdf.length; t++) {
      m -= xs[t - 1] * xs[t - 1] + xs[N - t] * xs[N - t];
      nsdf[t] = m > 1e-12 ? 2 * (re[t] / M) / m : 0;
    }
    // positive lobes after the first zero crossing; keep each lobe's maximum
    let pos = 1;
    while (pos < tauMax && nsdf[pos] > 0) pos++;
    const peaks = [];
    let bi = -1, bv = 0;
    for (; pos <= tauMax; pos++) {
      const v = nsdf[pos];
      if (v > 0) { if (v > bv) { bv = v; bi = pos; } }
      else if (bi > 0) { if (bi >= tauMin) peaks.push(bi); bi = -1; bv = 0; }
    }
    if (bi > 0 && bi >= tauMin && bi < tauMax) peaks.push(bi);
    if (!peaks.length) return null;
    let hi = 0; for (const p of peaks) if (nsdf[p] > hi) hi = nsdf[p];
    const thr = this.k * hi;
    let pk = peaks[0];
    for (const p of peaks) if (nsdf[p] >= thr) { pk = p; break; }
    const a = nsdf[pk - 1], b = nsdf[pk], c = nsdf[pk + 1];
    const den = a - 2 * b + c;
    const delta = den !== 0 ? 0.5 * (a - c) / den : 0;
    const clarity = b - 0.25 * (a - c) * delta;
    if (clarity < this.clarityMin) return null;
    let freq = fs / (pk + delta), refined = false;
    if (this.refine) {
      const r = refineSinusoid(xs, fs, freq);
      if (r) { freq = r.freq; refined = true; }
    }
    return { freq, clarity: Math.min(1, clarity), rms, refined };
  }
}
