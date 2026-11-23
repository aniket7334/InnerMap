// Spoken navigation directions, online and offline.
//   - In the Android app: Android's own text-to-speech (Capacitor plugin) - it uses the phone's
//     built-in voices, which work without internet.
//   - In a browser: the Web Speech API, preferring a voice installed on the device (works offline).
// Nothing here needs a network connection or sends text anywhere.
import { TextToSpeech } from '@capacitor-community/text-to-speech';

const native = () => Boolean(window.Capacitor?.isNativePlatform?.());
const listeners = new Set();
let lastSpoken = null; // { text, at } - shown on screen as a subtitle

/** Voice guidance possible on this device? */
export function voiceAvailable() {
  return native() || (typeof window !== 'undefined' && 'speechSynthesis' in window);
}

function pickVoice(lang) {
  const voices = window.speechSynthesis.getVoices();
  const base = lang.split('-')[0];
  const ok = (v) => v.lang && v.lang.toLowerCase().startsWith(base);
  // a voice on the device first (works offline), the user's own language/region first
  return (
    voices.find((v) => v.localService && v.lang === lang) ||
    voices.find((v) => v.localService && ok(v)) ||
    voices.find((v) => v.lang === lang) ||
    voices.find(ok) ||
    null
  );
}

/** Say a direction (replaces whatever is being said). */
export async function speak(text) {
  if (!text) return;
  lastSpoken = { text, at: Date.now() };
  listeners.forEach((fn) => fn(lastSpoken));
  const lang = navigator.language && /^en/i.test(navigator.language) ? navigator.language : 'en-IN';
  try {
    if (native()) {
      await TextToSpeech.stop().catch(() => {});
      await TextToSpeech.speak({ text, lang, rate: 1.0, pitch: 1.0, volume: 1.0, category: 'playback' });
      return;
    }
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice(lang);
    if (v) u.voice = v;
    u.lang = v?.lang || lang;
    u.rate = 1;
    window.speechSynthesis.speak(u);
  } catch {
    /* no speech engine / voice on this device: the subtitle still shows the direction */
  }
}

export function stopSpeaking() {
  try {
    if (native()) TextToSpeech.stop().catch(() => {});
    else window.speechSynthesis?.cancel();
  } catch {
    /* ignore */
  }
}

/** Follow what is said (for the on-screen subtitle). */
export function onSpoken(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ------------------------------------------------------------------ what to say
const nice = (m) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1).replace(/\.0$/, '')} kilometres` : `${Math.max(10, Math.round(m / 10) * 10)} metres`);

/** "Turn left onto X" -> spoken form; "Continue onto X" -> "Go straight onto X". */
export function spokenInstruction(text = '') {
  return String(text)
    .replace(/^Continue onto/i, 'Go straight onto')
    .replace(/^Continue\b/i, 'Go straight')
    .replace(/^Bear (left|right)/i, 'Keep $1')
    .replace(/^Make a sharp (left|right)/i, 'Turn sharp $1')
    .replace(/\bthe road\b$/i, 'the road ahead');
}

export const phrases = {
  start: (first, toNext, next) =>
    next ? `${spokenInstruction(first)}. In ${nice(toNext)}, ${spokenInstruction(next).replace(/^\w/, (c) => c.toLowerCase())}.` : `${spokenInstruction(first)}.`,
  ahead: (dist, text) => `In ${nice(dist)}, ${spokenInstruction(text).replace(/^\w/, (c) => c.toLowerCase())}.`,
  now: (text) => `${spokenInstruction(text)} now.`,
  straight: (dist) => `Go straight for ${nice(dist)}.`,
  arrived: (label) => (label && label !== 'Destination' ? `You have arrived at ${label}.` : 'You have arrived at your destination.'),
  rerouted: () => 'You left the route. Here is a new route.',
  offRoute: () => 'You are off the route.',
};
