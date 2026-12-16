// Tiny synthesized sound: no audio files, everything is WebAudio oscillators.
// The context starts on the first key press or click (browser autoplay rules).

let ctx = null;
let master = null;
let muted = false;
// Bumped on every mute toggle and every new alarm, so alarm pairs that were
// scheduled ahead can tell they are stale and stay silent. Without this,
// unmuting mid-alarm would revive the tail of an old burst.
let alarmGen = 0;
let alarmUntil = 0;

export function ensureAudio() {
  if (!ctx) {
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      // One master gain for every cue: M silences tones already playing and
      // tones scheduled ahead alike, not just tones started after the press.
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 1;
      master.connect(ctx.destination);
    } catch { ctx = null; master = null; }
  }
  if (ctx && ctx.state === 'suspended') ctx.resume();
}

export function toggleMute() {
  muted = !muted;
  alarmGen++;
  alarmUntil = 0;
  if (master && ctx) master.gain.setValueAtTime(muted ? 0 : 1, ctx.currentTime);
  return muted;
}
export function isMuted() { return muted; }

function tone(freq, dur, type = 'sine', gain = 0.08, slideTo = null, delay = 0) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  // Short fade-in, longer fade-out: no clicks, pitch carries the urgency.
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.008, dur * 0.2));
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(master || ctx.destination);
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
  // Spotted alarm: a two-tone pair (660 Hz, breath, 880 Hz) repeated five
  // times over about 2.4 s. Sine, not sawtooth — the pitch jump and cadence
  // read as an alarm without grating. Overlapping triggers (guard + camera
  // at once, or caught during an alert) coalesce into the burst already
  // playing instead of stacking louder.
  alarm: () => {
    if (!ctx || muted) return;
    const now = ctx.currentTime;
    if (now < alarmUntil) return;
    const gen = ++alarmGen;
    alarmUntil = now + 2.6;
    for (let i = 0; i < 5; i++) {
      const at = i * 520;
      setTimeout(() => {
        if (gen !== alarmGen || muted) return;
        tone(660, 0.12, 'sine', 0.075);
        tone(880, 0.15, 'sine', 0.075, null, 0.165);
      }, at);
    }
  },
  alert: () => sfx.alarm(),
  caught:  () => tone(220, 0.6, 'sawtooth', 0.09, 70),
  win:     () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'sine', 0.07, null, i * 0.13)),
  door:    () => tone(180, 0.2, 'triangle', 0.05, 120),
};
