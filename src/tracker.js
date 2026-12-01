// Smooths raw detections: median + adaptive EMA in the log-frequency domain, short hold after dropouts,
// instant re-lock on a new note.
export class Tracker {
  constructor(opts = {}) {
    this.holdMs = opts.holdMs == null ? 450 : opts.holdMs;
    this.clarityMin = opts.clarityMin || 0.85;
    this.reset();
  }
  reset() { this.hist = []; this.s = null; this.lastSeen = -1e9; this.since = null; }
  // det: {freq, clarity} | null ; nowMs: timestamp
  update(det, nowMs) {
    if (det && det.freq > 0 && det.clarity >= this.clarityMin) {
      const lf = Math.log2(det.freq);
      if (this.s !== null && Math.abs(1200 * (lf - this.s)) > 60) { this.hist = []; this.s = null; }
      this.hist.push(lf); if (this.hist.length > 5) this.hist.shift();
      const sorted = this.hist.slice().sort((a, b) => a - b);
      const med = sorted[sorted.length >> 1];
      if (this.s === null) { this.s = lf; this.since = nowMs; }
      else if (this.hist.length < 5) this.s = med; // settle on the median first, so one ragged onset window can't anchor the reading
      else {
        const dc = Math.abs(1200 * (med - this.s));
        const alpha = dc < 2 ? 0.12 : dc < 8 ? 0.22 : 0.45;
        this.s += alpha * (med - this.s);
      }
      this.lastSeen = nowMs;
      return { active: true, held: false, freq: 2 ** this.s, since: this.since };
    }
    if (this.s !== null && nowMs - this.lastSeen < this.holdMs) {
      return { active: true, held: true, freq: 2 ** this.s, since: this.since };
    }
    this.reset();
    return { active: false, held: false, freq: 0, since: null };
  }
}
