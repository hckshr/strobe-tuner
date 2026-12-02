# Strobe Tuner

A Peterson-style strobe guitar tuner that runs in the browser. Circular strobe wheel, sweetened tunings, A4 calibration, capo/drop, and a built-in test tone so you can watch the strobe without a guitar.

**Try it:** [strobe-tuner.hckshr.workers.dev](https://strobe-tuner.hckshr.workers.dev/)

![Strobe Tuner locked on E2](docs/screenshot.png)

## How to use it

1. Tap **Tap to start** and allow the microphone, then play a string. Or tap **try the test tone** to see it work with no guitar.
2. Read the strobe. **Clockwise = sharp, counter-clockwise = flat, standing still = in tune.** Within ±1¢ the wheel glows and an IN TUNE lamp lights.
3. The four rings are octave rings. Each turns at the same direction but 1×, 2×, 4× and 8× the speed (inner to outer), so the outer ring creeps visibly at 1¢ while the inner ring shows big errors.
4. Pick a **Tuning**, set **A4** (430–450 Hz), and use **Drop / Capo** (−6 to +5 semitones) to rename the pitches the way Peterson's DROP/KEY does: with a capo at fret 2, open E still reads E.

Audio never leaves the device. The mic is opened raw (`echoCancellation`, `noiseSuppression`, `autoGainControl` all off) so the pitch isn't smeared.

## Features

- Wheel display on `<canvas>` at 60 fps, or a linear strobe **Bar**. Themes: Classic Amber, Strobo Blue, Emerald, High-Contrast White.
- Big note name and octave, cents to 0.1¢, frequency in Hz, target Hz and offset for the active tuning, and a string indicator for the preset.
- Tunings: Chromatic (Equal), **GTR Sweetened**, Drop D, Half-Step Down (E♭), **DADGAD**, Open G, **Bass**.
- Pitch detection: McLeod Pitch Method (FFT-based normalized square difference) with parabolic interpolation, harmonic-aware peak choice, and a Hann-windowed fundamental refinement. Range 38 Hz–1.7 kHz. RMS gate with three sensitivity settings that keeps following a note as it decays through a laptop or phone mic, median + adaptive smoothing, octave-jump hysteresis, and a hold that fades the last sharp/flat reading instead of blanking it.
- Test signal: pure or guitar-like tone on any note E1–E6 with ±50¢ detune (quick −10 / −7 / 0 / +7 / +10¢), fed straight into the analyser.
- Clear mic states: blocked, no microphone, busy, disconnected, unsupported.

## Sweetened tunings

Offsets are cents from equal temperament, per pitch class, in every octave, and they follow the written note when Drop/Capo is on:

| Preset | Offsets |
|---|---|
| GTR | E −2.3, B −2.1, G −0.4, A 0.0, D 0.0 |
| DADGAD | D −0.6, G −1.2, A +1.1 |
| Bass | E −4.3, A −1.6, D −1.6, G −0.8 |
| Drop D, E♭, Open G, Chromatic | none |

GTR and DADGAD match the offsets Peterson publishes for the StroboFlip. The bass values are the commonly measured Peterson bass offsets. This is a fan implementation, not affiliated with Peterson.

## Development

```
npm install
npm run build      # src/* -> index.html + worker.js
npm test           # build + unit tests (detector accuracy, tuning math, tracker, strobe, build)
npm run smoke      # headless Chrome: test tone, fake mic, denied mic, screenshots (needs google-chrome)
npm run deploy     # build + wrangler deploy
```

`src/pitch.js` (detector), `src/tracker.js` (smoothing), `src/tuning.js` (notes, A4, transpose, sweeteners), `src/strobe.js` (ring geometry), `src/audio.js` (Web Audio), `src/ui.js` (display and controls). `build.js` inlines everything into one page and wraps it in a tiny Worker (`wrangler.toml`).

## Limits

Browsers only give the pitch of what the mic hears, so a loud room or a very quiet pickup can fool any tuner. Use **Loud only** sensitivity on a noisy stage. The test tone on a phone speaker is quiet at low notes, but the strobe reads the internal signal.
