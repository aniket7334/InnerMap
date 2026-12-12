// Short voice-mode sounds, made with the Web Audio API (no sound files):
//   start - two rising notes (listening now)
//   done  - two falling notes (heard you)
//   error - one low note
// Resolves when the sound has finished, so listening can start after the chime.
let ctx = null;

const NOTES = {
  start: [
    [660, 0, 0.09],
    [880, 0.1, 0.12],
  ],
  done: [
    [880, 0, 0.09],
    [660, 0.1, 0.12],
  ],
  error: [[330, 0, 0.22]],
};

export async function playVoiceTone(kind) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = ctx || new AC();
    if (ctx.state === 'suspended') await ctx.resume();
    const now = ctx.currentTime + 0.02;
    let end = now;
    for (const [freq, at, len] of NOTES[kind] || []) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      // soft attack and release, so it sounds like a chime and not a click
      gain.gain.setValueAtTime(0, now + at);
      gain.gain.linearRampToValueAtTime(0.18, now + at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + len);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + at);
      osc.stop(now + at + len + 0.02);
      end = Math.max(end, now + at + len);
    }
    await new Promise((r) => setTimeout(r, Math.max(0, (end - ctx.currentTime) * 1000) + 40));
  } catch {
    /* no sound on this device: voice search still works */
  }
}
