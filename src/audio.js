// Web Audio engine: microphone (raw, no processing), optional internal test-tone generator, one analyser.
class TunerEngine {
  constructor() {
    this.ctx = null; this.analyser = null; this.bus = null; this.stream = null; this.micSrc = null; this.micGain = null;
    this.osc = null; this.toneGain = null; this.toneSend = null; this.toneOn = false; this.buf = null; this.wave = "pure";
  }
  get micActive() { return !!(this.stream && this.stream.getAudioTracks().some((t) => t.readyState === "live")); }
  ensureContext(minBuffer) {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw Object.assign(new Error("Web Audio is not supported in this browser."), { name: "NoWebAudio" });
    this.ctx = new AC({ latencyHint: "interactive" });
    const c = this.ctx;
    this.bus = c.createGain();
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 2 ** Math.ceil(Math.log2(Math.max(minBuffer || 8192, 2048)));
    this.analyser.smoothingTimeConstant = 0;
    this.buf = new Float32Array(this.analyser.fftSize);
    this.bus.connect(this.analyser);
    const sink = c.createGain(); sink.gain.value = 0; // keeps the analyser pulled on every browser (Safari)
    this.analyser.connect(sink); sink.connect(c.destination);
    return c;
  }
  // Must run inside the tap handler so iOS Safari unlocks audio.
  async unlock(minBuffer) {
    const c = this.ensureContext(minBuffer);
    try { const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); } catch (e) {}
    if (c.state !== "running") { try { await c.resume(); } catch (e) {} }
    return c;
  }
  async startMic() {
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw Object.assign(new Error("Microphone access needs a secure (https) page and a modern browser."), { name: "NoMediaDevices" });
    }
    if (this.micActive) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      video: false,
    });
    this.stream = stream;
    const c = this.ctx;
    this.micSrc = c.createMediaStreamSource(stream);
    this.micGain = c.createGain();
    this.micGain.gain.value = this.toneOn ? 0 : 1;
    this.micSrc.connect(this.micGain); this.micGain.connect(this.bus);
    stream.getAudioTracks().forEach((t) => t.addEventListener("ended", () => { this.stopMic(); if (this.onMicEnded) this.onMicEnded(); }));
  }
  stopMic() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    try { if (this.micSrc) this.micSrc.disconnect(); if (this.micGain) this.micGain.disconnect(); } catch (e) {}
    this.stream = null; this.micSrc = null; this.micGain = null;
  }
  _periodicWave() {
    const imag = new Float32Array([0, 1, 0.62, 0.42, 0.3, 0.2, 0.14, 0.1, 0.07, 0.05]);
    return this.ctx.createPeriodicWave(new Float32Array(imag.length), imag);
  }
  // Starts or retunes the reference tone. freq in Hz. The analyser hears it directly (no speaker round-trip needed).
  setTone(freq, wave, volume) {
    const c = this.ctx, now = c.currentTime;
    this.wave = wave;
    if (!this.osc) {
      this.osc = c.createOscillator();
      this.toneGain = c.createGain(); this.toneGain.gain.value = 0;
      this.toneSend = c.createGain(); this.toneSend.gain.value = 0.3;
      this.osc.connect(this.toneGain); this.osc.connect(this.toneSend);
      this.toneGain.connect(c.destination); this.toneSend.connect(this.bus);
      this.osc.start();
    }
    if (wave === "guitar") this.osc.setPeriodicWave(this._periodicWave()); else this.osc.type = "sine";
    this.osc.frequency.setTargetAtTime(freq, now, 0.008);
    this.toneGain.gain.setTargetAtTime(volume, now, 0.03);
    this.toneSend.gain.setTargetAtTime(wave === "guitar" ? 0.18 : 0.3, now, 0.03);
    this.toneOn = true;
    if (this.micGain) this.micGain.gain.setTargetAtTime(0, now, 0.02);
  }
  setToneVolume(v) { if (this.toneGain && this.toneOn) this.toneGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03); }
  stopTone() {
    this.toneOn = false;
    if (this.osc) {
      const o = this.osc, g = this.toneGain, s = this.toneSend, t = this.ctx.currentTime;
      g.gain.setTargetAtTime(0, t, 0.02); s.gain.setTargetAtTime(0, t, 0.02);
      setTimeout(() => { try { o.stop(); o.disconnect(); g.disconnect(); s.disconnect(); } catch (e) {} }, 200);
      this.osc = null; this.toneGain = null; this.toneSend = null;
    }
    if (this.micGain) this.micGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.02);
  }
  read() { if (!this.analyser) return null; this.analyser.getFloatTimeDomainData(this.buf); return this.buf; }
}
