// Tiny synthesized sound: no audio files, everything is WebAudio oscillators.
// The context starts on the first key press or click (browser autoplay rules).

let ctx = null;
let muted = false;

export function ensureAudio() {
  if (!ctx) {
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { ctx = null; }
  }
  if (ctx && ctx.state === 'suspended') ctx.resume();
}

export function toggleMute() { muted = !muted; return muted; }
export function isMuted() { return muted; }

function tone(freq, dur, type = 'sine', gain = 0.08, slideTo = null, delay = 0) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  amp.gain.setValueAtTime(gain, t0);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

export const sfx = {
  step:    () => tone(90 + Math.random() * 30, 0.07, 'triangle', 0.025),
  sneak:   () => tone(70, 0.05, 'triangle', 0.008),
  coin:    () => { tone(1560, 0.12, 'square', 0.03); tone(2090, 0.18, 'square', 0.025, null, 0.07); },
  throwCoin: () => tone(700, 0.15, 'sine', 0.03, 1400),
  lamp:    () => tone(320, 0.06, 'square', 0.04, 180),
  relic:   () => { tone(880, 0.25, 'sine', 0.07); tone(1320, 0.35, 'sine', 0.06, null, 0.12); },
  suspect: () => tone(520, 0.12, 'triangle', 0.05, 660),
  alert:   () => { tone(740, 0.16, 'sawtooth', 0.07); tone(740, 0.16, 'sawtooth', 0.07, null, 0.2); },
  caught:  () => tone(220, 0.6, 'sawtooth', 0.09, 70),
  win:     () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'sine', 0.07, null, i * 0.13)),
  door:    () => tone(180, 0.2, 'triangle', 0.05, 120),
};
