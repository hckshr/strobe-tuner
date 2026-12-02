export const APP_CONFIG = { name: "Strobe Tuner", version: "1.1.0" };

// RMS gates (full scale = 1). Normal/Quiet sit well below a laptop or phone mic's
// guitar tail; Loud only is the noisy-stage setting. The detector also opens a
// deeper tail gate once a note is already locked — see PitchDetector.tailGain.
export const GATES = { low: 0.006, normal: 0.00035, high: 0.00012 };

// Level meter domain, dBFS. Wide enough that a decaying tail is still on the scale.
export const METER_FLOOR_DB = -84;
export const METER_CEIL_DB = -6;
