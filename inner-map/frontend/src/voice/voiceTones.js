// Voice-mode sounds, made with the Web Audio API (no sound files):
//   start - a bright two-note rising chime when the voice card opens (listening now), with a short
//           vibration on phones
//   done  - two falling notes (heard you)
//   error - one low note
// Each note is a soft sine with a little of its octave on top (a bell-like "ding"), with a quick
// attack and a gentle fade. Resolves when the sound has finished, so listening starts after the
// chime (the mic does not hear it).
let ctx = null;

// [frequency Hz, start s, length s]
const NOTES = {
  start: [
    [783.99, 0, 0.16], // G5
    [1174.66, 0.13, 0.26], // D6
  ],
  done: [
    [1174.66, 0, 0.14],
    [783.99, 0.12, 0.24],
  ],
  error: [
    [392, 0, 0.18],
    [329.63, 0.16, 0.3],
  ],
};
const VOLUME = { start: 0.42, done: 0.36, error: 0.32 };

function note(out, freq, at, len, volume) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + len);
  gain.connect(out);
  for (const [mult, level] of [
    [1, 1],
    [2, 0.22], // octave: makes it ring like a bell
  ]) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq * mult;
    g.gain.value = level;
    osc.connect(g).connect(gain);
    osc.start(at);
    osc.stop(at + len + 0.03);
  }
}

export async function playVoiceTone(kind) {
  try {
    if (kind === 'start') navigator.vibrate?.(18);
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = ctx || new AC();
    if (ctx.state === 'suspended') await ctx.resume();
    const now = ctx.currentTime + 0.02;
    let end = now;
    const out = ctx.createDynamicsCompressor(); // louder without crackling on phone speakers
    out.connect(ctx.destination);
    for (const [freq, at, len] of NOTES[kind] || []) {
      note(out, freq, now + at, len, VOLUME[kind] || 0.35);
      end = Math.max(end, now + at + len);
    }
    await new Promise((r) => setTimeout(r, Math.max(0, (end - ctx.currentTime) * 1000) + 40));
  } catch {
    /* no sound on this device: voice search still works */
  }
}
