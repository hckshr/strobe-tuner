(function () {
  const $ = (id) => document.getElementById(id);
  const MINUS = "−";
  const meterPos = (db) => clamp((db - METER_FLOOR_DB) / (METER_CEIL_DB - METER_FLOOR_DB), 0, 1);
  const THEMES = ["amber", "blue", "emerald", "white"];
  const DEFAULTS = { preset: "chromatic", a4: 440, transpose: 0, theme: "amber", mode: "wheel", sens: "normal", wave: "pure", toneMidi: 40, detune: 10, vol: 0.25 };
  let S = Object.assign({}, DEFAULTS);
  try { Object.assign(S, JSON.parse(localStorage.getItem("strobe-tuner") || "{}")); } catch (e) {}
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  S.a4 = clamp(Number(S.a4) || 440, A4_MIN, A4_MAX); S.transpose = clamp(Math.round(Number(S.transpose) || 0), TRANSPOSE_MIN, TRANSPOSE_MAX);
  if (!THEMES.includes(S.theme)) S.theme = "amber";
  if (!PRESETS.some((p) => p.id === S.preset)) S.preset = "chromatic";
  const save = () => { try { localStorage.setItem("strobe-tuner", JSON.stringify(S)); } catch (e) {} };

  const engine = new TunerEngine();
  let detector = null, tracker = new Tracker();
  const cv = $("cv"), g = cv.getContext("2d"), wheel = $("wheel");
  const phases = [0, 0, 0, 0];
  let info = null, tracking = { active: false }, locked = false, lockCand = null, lastDetect = 0, lastT = 0, lastRms = 0, dpr = 1, W = 0, H = 0;
  let colors = { acc: "#ffb000", acc2: "#ffd470", dim: "#4a3300" };
  const cache = {};
  const setText = (id, v) => { if (cache[id] !== v) { cache[id] = v; $(id).textContent = v; } };
  const fmtC = (c) => (c > 0.049 ? "+" : c < -0.049 ? MINUS : "") + Math.abs(c).toFixed(1) + "¢";
  const fmtOff = (c) => (c > 0 ? "+" : c < 0 ? MINUS : "") + Math.abs(c).toFixed(1) + "¢";
  const cfg = () => ({ preset: S.preset, a4: S.a4, transpose: S.transpose });
  const preset = () => presetById(S.preset);

  // ---------- controls ----------
  function applyTheme() {
    document.body.dataset.theme = S.theme;
    const cs = getComputedStyle(document.body);
    colors = { acc: cs.getPropertyValue("--acc").trim(), acc2: cs.getPropertyValue("--acc2").trim(), dim: cs.getPropertyValue("--accdim").trim() };
    document.querySelector('meta[name=theme-color]').setAttribute("content", "#08090b");
    document.querySelectorAll("#themes button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === S.theme)));
  }
  function seg(idSeg, key, after) {
    const el = $(idSeg);
    const sync = () => el.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(String(S[key]) === b.dataset.v)));
    el.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S[key] = b.dataset.v; sync(); save(); if (after) after(); });
    sync();
  }
  function renderPresets() {
    const box = $("presets"); box.innerHTML = "";
    PRESETS.forEach((p) => {
      const b = document.createElement("button"); b.type = "button"; b.setAttribute("role", "radio"); b.textContent = p.name;
      b.setAttribute("aria-checked", String(p.id === S.preset));
      b.onclick = () => { S.preset = p.id; save(); renderPresets(); renderStrings(); tracker.reset(); };
      box.appendChild(b);
    });
    $("presetDesc").textContent = preset().desc;
  }
  function renderStrings() {
    const box = $("strings"); box.innerHTML = ""; const p = preset();
    if (!p.strings) return;
    p.strings.forEach((m, i) => {
      const n = noteName(m, p.flats), d = document.createElement("div");
      d.className = "s"; d.dataset.i = i; d.innerHTML = n.name + "<small>" + (p.strings.length - i) + " · " + n.name + n.octave + "</small>";
      box.appendChild(d);
    });
    cache.strOn = null;
  }
  function renderA4() { setText("a4v", S.a4.toFixed(1)); $("a4s").value = S.a4; renderOffsetNote(); }
  function renderTranspose() { setText("trv", (S.transpose > 0 ? "+" : S.transpose < 0 ? MINUS : "") + Math.abs(S.transpose)); setText("trl", transposeLabel(S.transpose)); $("trs").value = S.transpose; renderOffsetNote(); }
  function setA4(v) { S.a4 = clamp(Math.round(v * 10) / 10, A4_MIN, A4_MAX); save(); renderA4(); updateTone(); }
  function setTranspose(v) { S.transpose = clamp(Math.round(v), TRANSPOSE_MIN, TRANSPOSE_MAX); save(); renderTranspose(); tracker.reset(); }
  function stepHold(btn, fn) { // tap to step, hold to repeat
    let t = null, iv = null;
    const stop = () => { clearTimeout(t); clearInterval(iv); };
    btn.addEventListener("pointerdown", (e) => { e.preventDefault(); fn(); t = setTimeout(() => { iv = setInterval(fn, 70); }, 380); });
    ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => btn.addEventListener(ev, stop));
  }
  stepHold($("a4m"), () => setA4(S.a4 - 0.1)); stepHold($("a4p"), () => setA4(S.a4 + 0.1));
  $("a4s").addEventListener("input", (e) => setA4(parseFloat(e.target.value))); $("a4r").onclick = () => setA4(440);
  $("trm").onclick = () => setTranspose(S.transpose - 1); $("trp").onclick = () => setTranspose(S.transpose + 1);
  $("trs").addEventListener("input", (e) => setTranspose(parseFloat(e.target.value))); $("trr").onclick = () => setTranspose(0);
  $("themes").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S.theme = b.dataset.v; save(); applyTheme(); });
  seg("segMode", "mode", () => layoutMode());
  seg("segSens", "sens", () => { if (detector) detector.gate = GATES[S.sens] || GATES.normal; placeGate(); });
  seg("segWave", "wave", () => updateTone());
  function layoutMode() { wheel.classList.toggle("bar", S.mode === "bar"); resize(true); }
  function placeGate() { const db = 20 * Math.log10(GATES[S.sens] || GATES.normal); $("gateMark").style.left = meterPos(db) * 100 + "%"; }

  // ---------- test signal ----------
  const sel = $("toneNote");
  for (let m = 28; m <= 88; m++) { const n = noteName(m, false), o = document.createElement("option"); o.value = m; o.textContent = n.name + n.octave; sel.appendChild(o); }
  sel.value = S.toneMidi; S.detune = clamp(Number(S.detune), -50, 50); S.vol = clamp(Number(S.vol), 0, 1);
  const toneFreq = () => noteFreq(S.toneMidi, S.a4) * Math.pow(2, S.detune / 1200);
  function renderDetune() { setText("detV", fmtOff(S.detune)); $("detS").value = S.detune; }
  function updateTone() { if (engine.toneOn) engine.setTone(toneFreq(), S.wave, S.vol); renderToneBtn(); }
  function renderToneBtn() { const b = $("toneBtn"); b.textContent = engine.toneOn ? "■ Stop test tone" : "▶ Play test tone"; b.classList.toggle("on", engine.toneOn); }
  sel.addEventListener("change", () => { S.toneMidi = Number(sel.value); save(); updateTone(); });
  $("detS").addEventListener("input", (e) => { S.detune = parseFloat(e.target.value); save(); renderDetune(); updateTone(); });
  $("detQ").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S.detune = parseFloat(b.dataset.v); save(); renderDetune(); updateTone(); });
  $("volS").value = S.vol;
  $("volS").addEventListener("input", (e) => { S.vol = parseFloat(e.target.value); save(); engine.setToneVolume(S.vol); });
  async function toggleTone() {
    hideMsg();
    try {
      if (engine.toneOn) { engine.stopTone(); }
      else { await engine.unlock(16384); engine.setTone(toneFreq(), S.wave, S.vol); }
    } catch (e) { showError(e); }
    tracker.reset(); renderToneBtn(); renderStatus();
  }
  $("toneBtn").onclick = toggleTone;
  $("startTone").onclick = toggleTone;

  // ---------- mic ----------
  function showMsg(html) { const m = $("msg"); m.innerHTML = html; m.classList.remove("hide"); }
  function hideMsg() { $("msg").classList.add("hide"); }
  let errored = false;
  function showError(e) {
    errored = true;
    const n = (e && e.name) || "";
    if (n === "NotAllowedError" || n === "SecurityError" || n === "PermissionDeniedError")
      showMsg("<b>Microphone blocked.</b> Allow microphone access for this site (on iPhone: the <b>aA</b> menu, Website Settings, Microphone; or Settings, Safari, Microphone), then tap Start again. You can still use the test tone.");
    else if (n === "NotFoundError" || n === "DevicesNotFoundError" || n === "OverconstrainedError")
      showMsg("<b>No microphone found.</b> Plug one in or check your input device, then tap Start again. The test tone works without one.");
    else if (n === "NotReadableError" || n === "TrackStartError" || n === "AbortError")
      showMsg("<b>The microphone is busy.</b> Another app or tab may be using it. Close it and tap Start again.");
    else if (n === "NoMediaDevices")
      showMsg("<b>This page can't use the microphone here.</b> Open it over https in a current browser (Safari, Chrome, Edge, Firefox).");
    else if (n === "NoWebAudio")
      showMsg("<b>Web Audio isn't supported</b> in this browser. Try a current Safari or Chrome.");
    else showMsg("<b>Couldn't start audio.</b> " + String((e && e.message) || e));
  }
  async function startMic() {
    hideMsg(); errored = false; setStatus("busy", "Starting…");
    try {
      await engine.unlock(16384);   // inside the tap: unlocks iOS audio
      await engine.startMic();
      tracker.reset();
    } catch (e) { showError(e); }
    renderStatus();
  }
  function stopMic() { engine.stopMic(); tracker.reset(); renderStatus(); }
  engine.onMicEnded = () => { showMsg("<b>The microphone was disconnected.</b> Tap Start to reconnect."); renderStatus(); };
  $("startBtn").onclick = startMic;
  $("status").onclick = () => { if (engine.micActive) stopMic(); else if (engine.toneOn) toggleTone(); else startMic(); };
  function setStatus(cls, text) { const b = $("status"); b.className = "pill " + cls; setText("stText", text); }
  function renderStatus() {
    const run = engine.micActive || engine.toneOn;
    $("startwrap").classList.toggle("hide", run);
    if (engine.toneOn) setStatus("test", engine.micActive ? "Test tone · mic paused" : "Test tone");
    else if (engine.micActive) setStatus("on", "Mic on · tap to stop");
    else if (errored) setStatus("err", "Mic unavailable");
    else setStatus("", "Mic off");
    renderToneBtn();
  }
  document.addEventListener("pointerdown", () => { if (engine.ctx && engine.ctx.state !== "running" && (engine.micActive || engine.toneOn)) engine.ctx.resume().catch(() => {}); }, true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && engine.ctx && engine.ctx.state !== "running") engine.ctx.resume().catch(() => {}); });

  // ---------- readouts ----------
  function renderOffsetNote() {
    const p = preset(), el = $("offsetNote"); let h;
    const trTxt = S.transpose ? " · " + transposeLabel(S.transpose) : "";
    if (info && tracking.active && p.id !== "chromatic") {
      const lbl = info.stringNumber ? "String " + info.stringNumber + " · " : "";
      h = lbl + "target <b>" + info.targetHz.toFixed(2) + " Hz</b> · " + p.short + " offset <b>" + fmtOff(info.offset) + "</b>";
    } else if (info && tracking.active) {
      h = "Equal temperament · target <b>" + info.targetHz.toFixed(2) + " Hz</b>";
    } else if (p.id === "chromatic") h = "Equal temperament · A4 = " + S.a4.toFixed(1) + " Hz" + trTxt;
    else {
      const names = Object.keys(p.offsets).map(Number).sort((a, b) => a - b).map((pc) => (p.flats ? NAMES_FLAT : NAMES_SHARP)[pc] + " <b>" + fmtOff(p.offsets[pc]) + "</b>");
      h = names.length ? p.short + " offsets: " + names.join(" · ") + trTxt : p.name + " · equal temperament, offset <b>0.0¢</b>" + trTxt;
    }
    if (cache.off !== h) { cache.off = h; el.innerHTML = h; }
  }
  function updateReadout(now) {
    const act = tracking.active && info;
    const cue = act ? tuningCue(info.cents, locked) : null;
    wheel.classList.toggle("idle", !act);
    wheel.classList.toggle("locked", !!(act && locked));
    wheel.classList.toggle("sharp", !!(cue && cue.kind === "sharp"));
    wheel.classList.toggle("flat", !!(cue && cue.kind === "flat"));
    wheel.classList.toggle("intune", !!(cue && cue.kind === "in"));
    const fading = !!(act && tracking.held && tracking.fade < 0.98);
    wheel.classList.toggle("holding", fading);
    wheel.style.setProperty("--hold", fading ? String(tracking.fade) : "1");
    if (act) {
      const c = info.cents;
      setText("noteName", info.name); setText("noteOct", String(info.octave));
      setText("cents", cue.mark + fmtC(c)); setText("hz", tracking.freq.toFixed(2) + " Hz");
      setText("dir", cue.text);
      if (locked && !cache.lockSaid) { cache.lockSaid = true; $("sr").textContent = "In tune: " + info.name + info.octave; }
      if (!locked) cache.lockSaid = false;
      const on = info.stringIndex == null ? -1 : info.stringIndex;
      if (cache.strOn !== on) { cache.strOn = on; document.querySelectorAll("#strings .s").forEach((s) => s.classList.toggle("on", Number(s.dataset.i) === on)); }
    } else {
      setText("noteName", "–"); setText("noteOct", ""); setText("cents", "–"); setText("dir", "\u00a0");
      setText("hz", engine.micActive || engine.toneOn ? "Listening…" : "\u00a0");
      if (cache.strOn !== -1) { cache.strOn = -1; document.querySelectorAll("#strings .s.on").forEach((s) => s.classList.remove("on")); }
    }
    renderOffsetNote();
    const rms = lastRms, db = rms > 0 ? 20 * Math.log10(rms) : METER_FLOOR_DB;
    $("lvl").style.width = meterPos(db) * 100 + "%";
  }

  // ---------- drawing ----------
  function resize(force) {
    const r = wheel.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (force || cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    dpr = d; W = cv.width; H = cv.height;
  }
  function drawWheel(alpha, glow) {
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 * 0.985;
    g.clearRect(0, 0, W, H);
    // bezel + ticks
    g.lineWidth = Math.max(1, R * 0.006); g.strokeStyle = "#262a33"; g.beginPath(); g.arc(cx, cy, R * 0.985, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 60; i++) {
      const a = i / 60 * Math.PI * 2 - Math.PI / 2, major = i % 5 === 0, r1 = R * (major ? 0.935 : 0.955), r2 = R * 0.975;
      g.strokeStyle = major ? "#4a505c" : "#2b2f38"; g.lineWidth = Math.max(1, R * (major ? 0.007 : 0.004));
      g.beginPath(); g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); g.stroke();
    }
    // pointer at 12 o'clock
    g.fillStyle = colors.acc; g.globalAlpha = 0.9; g.beginPath(); g.moveTo(cx, cy - R * 0.915); g.lineTo(cx - R * 0.03, cy - R * 0.965); g.lineTo(cx + R * 0.03, cy - R * 0.965); g.closePath(); g.fill(); g.globalAlpha = 1;
    // rings
    const t = R * 0.07, gap = R * 0.015, r0 = R * 0.56;
    for (let i = 0; i < RINGS.length; i++) {
      const ri = r0 + i * (t + gap), ro = ri + t, B = RINGS[i].bands, per = Math.PI * 2 / B, off = phases[i] * Math.PI / 180 - Math.PI / 2;
      g.globalAlpha = alpha * (0.72 + 0.28 * (i / 3)); g.fillStyle = colors.acc;
      if (glow) { g.shadowColor = colors.acc; g.shadowBlur = R * 0.05; }
      g.beginPath();
      for (let b = 0; b < B; b++) { const a0 = off + b * per, a1 = a0 + per * 0.5; g.moveTo(cx + Math.cos(a0) * ri, cy + Math.sin(a0) * ri); g.arc(cx, cy, ro, a0, a1); g.arc(cx, cy, ri, a1, a0, true); g.closePath(); }
      g.fill(); g.shadowBlur = 0;
    }
    g.globalAlpha = 1;
    // inner hole rim
    g.strokeStyle = glow ? colors.acc : "#2a2e37"; g.lineWidth = Math.max(1.5, R * (glow ? 0.01 : 0.006));
    if (glow) { g.shadowColor = colors.acc; g.shadowBlur = R * 0.06; }
    g.beginPath(); g.arc(cx, cy, R * 0.51, 0, Math.PI * 2); g.stroke(); g.shadowBlur = 0;
  }
  function drawBar(alpha, glow) {
    g.clearRect(0, 0, W, H);
    const rowH = H * 0.058, gap = H * 0.016, ys = [H * 0.045, H * 0.045 + rowH + gap, H * 0.955 - 2 * rowH - gap, H * 0.955 - rowH];
    const order = [3, 2, 1, 0];
    for (let k = 0; k < 4; k++) {
      const ri = order[k], B = RINGS[ri].bands, per = W / B * 1.0, off = phases[ri] / 360 * W, y = ys[k];
      g.globalAlpha = 1; g.fillStyle = "#14171c"; g.fillRect(0, y, W, rowH);
      g.globalAlpha = alpha * (0.72 + 0.28 * (ri / 3)); g.fillStyle = colors.acc;
      if (glow) { g.shadowColor = colors.acc; g.shadowBlur = H * 0.03; }
      g.save(); g.beginPath(); g.rect(0, y, W, rowH); g.clip();
      for (let b = -1; b <= B; b++) g.fillRect(((off + b * per) % (W + per) + (W + per)) % (W + per) - per, y, per * 0.5, rowH);
      g.restore(); g.shadowBlur = 0;
    }
    g.globalAlpha = 1;
    // center reference line markers
    g.fillStyle = colors.acc; const m = W * 0.012;
    for (const y of [ys[1] + rowH + gap * 0.2, ys[2] - gap * 0.2 - m]) { g.beginPath(); g.moveTo(W / 2 - m, y); g.lineTo(W / 2 + m, y); g.lineTo(W / 2, y + (y < H / 2 ? m : -m) * 1.4); g.closePath(); g.fill(); }
  }

  // ---------- main loop ----------
  function detectStep(now) {
    if (!(engine.ctx && engine.ctx.state === "running" && (engine.micActive || engine.toneOn))) { tracking = { active: false }; info = null; lastRms = 0; return; }
    if (!detector || detector.fs !== engine.ctx.sampleRate) detector = new PitchDetector(engine.ctx.sampleRate, { gate: GATES[S.sens] || GATES.normal });
    const buf = engine.read(); if (!buf) return;
    const det = detector.detect(buf, tracker.hintFreq);
    lastRms = detector.lastRms;
    tracking = tracker.update(det, now);
    if (tracking.active) {
      info = analyzeFrequency(tracking.freq, cfg());
      const ac = Math.abs(info.cents), same = lockCand && lockCand.midi === info.soundMidi;
      if (!tracking.held) {
        if (locked) { if (ac > 1.6 || !same) { locked = false; lockCand = null; } }
        else if (ac <= 1.0) { if (!same) lockCand = { midi: info.soundMidi, t: now }; else if (now - lockCand.t >= 150) locked = true; }
        else lockCand = null;
      }
    } else { info = null; locked = false; lockCand = null; }
  }
  function frame(ts) {
    const dt = lastT ? Math.min(0.05, (ts - lastT) / 1000) : 0.016; lastT = ts;
    if (ts - lastDetect >= 20) { lastDetect = ts; detectStep(ts); }
    resize(false);
    const act = tracking.active && info;
    if (act) advancePhases(phases, info.cents, dt);
    // Full brightness through a short gap. Only the later part of the hold fades,
    // and it stays legible so sharp/flat can still be read as the note dies.
    const alpha = act ? (tracking.fade == null ? 1 : Math.max(0.4, tracking.fade)) : 0.16;
    (S.mode === "bar" ? drawBar : drawWheel)(alpha, !!(act && locked));
    updateReadout(ts);
    requestAnimationFrame(frame);
  }

  window.addEventListener("resize", () => resize(true));
  // boot
  applyTheme(); renderPresets(); renderStrings(); renderA4(); renderTranspose(); renderDetune(); layoutMode(); placeGate(); renderStatus();
  if (!window.isSecureContext || !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) {
    showMsg("<b>Microphone input isn't available here.</b> Open this page over https in a current browser. The test tone below still works.");
  }
  window.__tuner = { get state() { return { S, info, tracking, locked, phases: phases.slice(), micActive: engine.micActive, toneOn: engine.toneOn }; }, engine };
  requestAnimationFrame(frame);
})();
