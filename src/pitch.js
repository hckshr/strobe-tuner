// Pitch detection: McLeod Pitch Method (normalized square difference via FFT autocorrelation)
// + parabolic peak interpolation + harmonic-aware peak choice + a Hann-windowed
// fundamental refinement. Built for a plucked string: pick click, strong partials,
// inharmonicity, and a long quiet tail through a mic.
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
function rmsOf(x) {
  const N = x.length;
  if (!N) return 0;
  let mean = 0;
  for (let i = 0; i < N; i++) mean += x[i];
  mean /= N;
  let e = 0;
  for (let i = 0; i < N; i++) { const v = x[i] - mean; e += v * v; }
  return Math.sqrt(e / N);
}
function centsDiff(a, b) { return 1200 * Math.log2(a / b); }
function sinePower(x, fs, f) {
  const N = x.length, w = hann(N);
  const om = 2 * Math.PI * f / fs, cr = Math.cos(om), ci = Math.sin(om);
  let pr = 1, pi = 0, sr = 0, si = 0;
  for (let n = 0; n < N; n++) {
    const v = x[n] * w[n];
    sr += v * pr; si -= v * pi;
    const t = pr * cr - pi * ci; pi = pr * ci + pi * cr; pr = t;
  }
  return sr * sr + si * si;
}
// True when f is within `cents` of ref times 2, 3, 4, 1/2, 1/3 or 1/4.
function harmonicOf(f, ref, cents = 55) {
  if (!(f > 0) || !(ref > 0)) return false;
  const ratio = f / ref;
  for (const k of [2, 3, 4, 0.5, 1 / 3, 0.25]) {
    if (Math.abs(1200 * Math.log2(ratio / k)) < cents) return true;
  }
  return false;
}
function interpPeak(nsdf, pk) {
  const a = nsdf[pk - 1], b = nsdf[pk], c = nsdf[pk + 1];
  const den = a - 2 * b + c;
  let delta = den !== 0 ? 0.5 * (a - c) / den : 0;
  if (delta > 0.5) delta = 0.5; else if (delta < -0.5) delta = -0.5;
  const clarity = b - 0.25 * (a - c) * delta;
  return { tau: pk + delta, clarity };
}
function choose(a, b, hint, preferB) {
  if (!a) return b || null;
  if (!b) return a;
  if (hint > 0) {
    const da = Math.abs(centsDiff(a.freq, hint)), db = Math.abs(centsDiff(b.freq, hint));
    if (da < 40 && db > 90) return a;
    if (db < 40 && da > 90) return b;
  }
  const close = Math.abs(centsDiff(a.freq, b.freq));
  if (close < 8 && a.refined !== b.refined) return a.refined ? a : b;
  // `a` is the more recent window. When it is already periodic, keep it: the longer
  // window still contains the pick (or silence) and pulls the attack the wrong way.
  // The longer window is used when the recent audio is too messy to trust.
  if (a.clarity + 0.03 >= b.clarity) return a;
  if (preferB) return b;
  return b.clarity > a.clarity ? b : a;
}

// Refine the fundamental: maximise the Hann-windowed DFT power in +/-0.8% around f0 (golden-section search).
// Returns null when there is no distinct peak, so the caller keeps the MPM estimate.
// A fundamental that is only a few percent of the energy is left to MPM: refining it
// fits leakage from the stronger partials and walks the pitch off by a cent or two.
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
  const boundLo = f0 * 0.992, boundHi = f0 * 1.008;
  let lo = boundLo, hi = boundHi;
  const g = 0.6180339887498949;
  let c = hi - g * (hi - lo), d = lo + g * (hi - lo), pc = power(c), pd = power(d);
  for (let it = 0; it < 20; it++) {
    if (pc > pd) { hi = d; d = c; pd = pc; c = hi - g * (hi - lo); pc = power(c); }
    else { lo = c; c = d; pc = pd; d = lo + g * (hi - lo); pd = power(d); }
  }
  const f = (lo + hi) / 2;
  if (f < f0 * 0.9925 || f > f0 * 1.0075) return null; // pinned to the edge: no real peak
  const mid = power(f);
  const edge = Math.max(power(boundLo), power(boundHi));
  // A low guitar fundamental is only a fraction of a bin wide inside this window, so the
  // peak is real but shallow. A slope that runs into the search edge is rejected above.
  if (!(mid >= edge * 1.004)) return null;
  const a = 2 * Math.sqrt(mid) / wsum;
  const ratio = (a * a / 2) / (msw || 1e-30);
  // Below this, the lobe is leakage from a stronger partial and the search walks off the pitch.
  if (!(ratio >= 0.05)) return null;
  return { freq: f, ratio };
}

export class PitchDetector {
  constructor(sampleRate, opts = {}) {
    this.fs = sampleRate;
    this.minFreq = opts.minFreq || 38;
    this.maxFreq = opts.maxFreq || 1700;
    // Normal sensitivity. A locked note is followed down to gate * tailGain (see detect).
    this.gate = opts.gate == null ? 0.00035 : opts.gate;
    this.tailGain = opts.tailGain == null ? 0.28 : opts.tailGain;
    this.clarityMin = opts.clarityMin == null ? 0.58 : opts.clarityMin;
    this.k = opts.k || 0.92;                                 // MPM peak-choice constant
    this.refine = opts.refine !== false;
    this.n1 = 2 ** Math.ceil(Math.log2(sampleRate * 0.07));  // 4096 at 44.1/48 kHz
    this.n2 = this.n1 * 2;                                   // longer window for the lowest strings
    this.bufferSize = this.n2;
    this.lastRms = 0;
  }
  // hintFreq: smoothed pitch already on screen. Used only to reject an octave-class glitch
  // back toward that pitch when the fundamental partial is actually present.
  detect(buf, hintFreq = 0) {
    if (!buf || buf.length < this.n1) return null;
    const hint = hintFreq > 0 && Number.isFinite(hintFreq) ? hintFreq : 0;
    const gate = hint ? this.gate * this.tailGain : this.gate;
    const short = buf.subarray(buf.length - this.n1);
    this.lastRms = rmsOf(short);
    let r = this.lastRms >= gate ? this._run(short, hint, gate) : null;
    // The newest half of the window skips a pick click sitting in the older half.
    // Only trust it once it covers at least four periods.
    if (this.n1 >= 2048 && (!r || r.clarity < 0.9)) {
      const half = short.subarray(this.n1 >> 1);
      const minF = this.fs * 4 / half.length;
      if (rmsOf(half) >= gate) {
        const rh = this._run(half, hint, gate);
        if (rh && rh.freq >= minF) r = choose(r, rh, hint, false);
      }
    }
    if (buf.length >= this.n2 && (!r || r.freq < 100 || (hint > 0 && hint < 100))) {
      const long = buf.subarray(buf.length - this.n2);
      const rl = rmsOf(long) >= gate ? this._run(long, hint, gate) : null;
      r = choose(r, rl, hint, true);
    }
    return r;
  }
  _run(x, hint, gate) {
    const N = x.length, fs = this.fs;
    let mean = 0; for (let i = 0; i < N; i++) mean += x[i]; mean /= N;
    const xs = new Float64Array(N); let e = 0;
    for (let i = 0; i < N; i++) { const v = x[i] - mean; xs[i] = v; e += v * v; }
    const rms = Math.sqrt(e / N);
    if (!(rms >= gate)) return null;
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
    let best = interpPeak(nsdf, pk);
    const chosenIsMax = nsdf[pk] >= hi - 1e-9;
    best = this._preferFundamental(xs, nsdf, peaks, best, hint, chosenIsMax);
    const clarity = best.clarity;
    if (!(clarity >= this.clarityMin)) return null;
    // Quiet frames must be obviously periodic. A loud attack can be messier and still usable.
    if (clarity < 0.8 && rms < this.gate * 8) return null;
    let freq = fs / best.tau, refined = false;
    if (this.refine) {
      const rr = refineSinusoid(xs, fs, freq);
      if (rr) { freq = rr.freq; refined = true; }
    }
    if (!(freq > 0) || !Number.isFinite(freq)) return null;
    return { freq, clarity: Math.min(1, Math.max(0, clarity)), rms, refined };
  }
  // Step from a harmonic partial back to the fundamental when that partial is really there.
  // A later NSDF lobe alone is not evidence: every periodic tone has one at twice the period.
  _preferFundamental(xs, nsdf, peaks, best, hint, chosenIsMax) {
    const fs = this.fs;
    let cur = best;
    const freqOf = (peak) => fs / peak.tau;
    if (hint > 0 && harmonicOf(freqOf(cur), hint)) {
      let alt = null;
      for (const p of peaks) {
        const ip = interpPeak(nsdf, p);
        if (ip.clarity < 0.55) continue;
        if (Math.abs(centsDiff(freqOf(ip), hint)) > 45) continue;
        if (!alt || ip.clarity > alt.clarity) alt = ip;
      }
      if (alt) {
        const pAlt = sinePower(xs, fs, freqOf(alt));
        const pCur = sinePower(xs, fs, freqOf(cur));
        if (pAlt > pCur * 0.1) return alt;
      }
    }
    // No locked note yet: only reconsider when MPM's first-above-threshold peak is not the
    // strongest lobe (the usual octave-up mistake when a partial clears k * the fundamental).
    if (hint > 0 || chosenIsMax) return cur;
    let f = freqOf(cur);
    for (let div = 2; div <= 3; div++) {
      const sub = f / div;
      if (sub < this.minFreq) break;
      const target = fs / sub;
      let alt = null;
      for (const p of peaks) {
        if (Math.abs(p - target) > target * 0.08) continue;
        const ip = interpPeak(nsdf, p);
        if (ip.clarity < 0.6) continue;
        if (!alt || ip.clarity > alt.clarity) alt = ip;
      }
      if (!alt) break;
      const pSub = sinePower(xs, fs, freqOf(alt));
      const pCur = sinePower(xs, fs, f);
      if (!(pSub > pCur * 0.08)) break;
      cur = alt;
      f = freqOf(alt);
    }
    return cur;
  }
}
