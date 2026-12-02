// Smooths raw detections: median + adaptive EMA in the log-frequency domain.
// A new, clearly different note re-locks immediately. An octave/harmonic glitch,
// or one low-clarity outlier, does not. After the signal is gone the last pitch
// stays up at full strength, then fades, instead of blanking.
function median(a) {
  const s = a.slice().sort((x, y) => x - y);
  return s[s.length >> 1];
}
function isHarmonic(f, ref) {
  if (!(f > 0) || !(ref > 0)) return false;
  const ratio = f / ref;
  for (const k of [2, 3, 4, 0.5, 1 / 3, 0.25]) {
    if (Math.abs(1200 * Math.log2(ratio / k)) < 55) return true;
  }
  return false;
}
export class Tracker {
  constructor(opts = {}) {
    this.holdMs = opts.holdMs == null ? 2000 : opts.holdMs;
    this.solidMs = opts.solidMs == null ? 650 : opts.solidMs;
    this.clarityMin = opts.clarityMin == null ? 0.74 : opts.clarityMin;
    this.continueMin = opts.continueMin == null ? 0.6 : opts.continueMin;
    this.reset();
  }
  reset() {
    this.hist = [];
    this.s = null;
    this.lastSeen = -1e9;
    this.since = null;
    this.arm = null;
    this.pending = null;
  }
  // Pitch the detector should prefer, including during the hold/fade. 0 when idle.
  get hintFreq() { return this.s === null ? 0 : 2 ** this.s; }
  _live() { return { active: true, held: false, fade: 1, freq: 2 ** this.s, since: this.since }; }
  _idle() { return { active: false, held: false, fade: 0, freq: 0, since: null }; }
  _hold(nowMs) {
    if (this.s === null) return this._idle();
    const age = nowMs - this.lastSeen;
    const total = this.holdMs;
    if (!(age < total)) { this.reset(); return this._idle(); }
    const solid = Math.min(this.solidMs, total);
    let fade = 1;
    if (age > solid && total > solid) fade = 1 - 0.6 * ((age - solid) / (total - solid));
    return { active: true, held: true, fade, freq: 2 ** this.s, since: this.since };
  }
  // det: {freq, clarity} | null ; nowMs: timestamp
  update(det, nowMs) {
    const freq = det && det.freq > 0 && Number.isFinite(det.freq) ? det.freq : 0;
    const clarity = freq ? det.clarity || 0 : 0;
    if (!freq) { this.arm = null; return this._hold(nowMs); }
    const lf = Math.log2(freq);

    if (this.s === null) {
      if (clarity < this.clarityMin) { this.arm = null; return this._idle(); }
      const agree = this.arm && Math.abs(1200 * (lf - this.arm.lf)) <= 25;
      if (clarity >= 0.93 || (agree && this.arm.n >= 1)) {
        const blend = agree && Math.abs(1200 * (lf - this.arm.lf)) <= 6;
        this.hist = blend ? [this.arm.lf, lf] : [lf];
        this.s = blend ? (this.arm.lf + lf) / 2 : lf;
        this.since = nowMs;
        this.lastSeen = nowMs;
        this.arm = null;
        this.pending = null;
        return this._live();
      }
      this.arm = { lf, n: agree ? this.arm.n + 1 : 1 };
      return this._idle();
    }

    const delta = 1200 * (lf - this.s);
    const ad = Math.abs(delta);
    if (ad <= 65) {
      this.pending = null;
      if (clarity < this.continueMin) return this._hold(nowMs);
      const rms = det.rms > 0 ? det.rms : 0;
      if (this.hist.length >= 5) {
        const medNow = median(this.hist);
        const off = Math.abs(1200 * (lf - medNow));
        // Near the noise floor the estimate wanders by several cents. Keep the last
        // stable pitch on screen (and keep it "live") instead of letting the tail walk.
        if (rms > 0 && rms < 0.0012 && off < 30) { this.lastSeen = nowMs; return this._live(); }
        if (clarity < 0.88 && off > 15) { this.lastSeen = nowMs; return this._live(); }
      }
      if (clarity < this.clarityMin && ad > 8) return this._hold(nowMs);
      this.hist.push(lf);
      if (this.hist.length > 5) this.hist.shift();
      const med = median(this.hist);
      if (this.hist.length < 5) this.s = med;
      else {
        const dc = Math.abs(1200 * (med - this.s));
        // Sub-cent noise stays put. A real correction of a few cents still moves on this frame.
        const alpha = dc < 0.8 ? 0.1 : dc < 2.5 ? 0.28 : dc < 8 ? 0.55 : 0.75;
        this.s += alpha * (med - this.s);
      }
      this.lastSeen = nowMs;
      return this._live();
    }

    // A different note. A clean jump re-locks on this frame. A harmonic-sized jump
    // (the typical octave miss on a decaying pluck) has to repeat before it wins.
    const harm = isHarmonic(freq, 2 ** this.s);
    const instant = clarity >= 0.93 && !harm;
    const near = this.pending && Math.abs(1200 * Math.log2(freq / this.pending.freq)) < 40;
    if (near) this.pending.n += 1;
    else this.pending = { freq, n: 1 };
    const need = harm ? 3 : 2;
    if (instant || this.pending.n >= need) {
      this.hist = [lf];
      this.s = lf;
      this.since = nowMs;
      this.lastSeen = nowMs;
      this.pending = null;
      this.arm = null;
      return this._live();
    }
    return this._hold(nowMs);
  }
}
