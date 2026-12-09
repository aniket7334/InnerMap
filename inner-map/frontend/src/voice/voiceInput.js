// Voice input: say a place instead of typing it (search and directions).
// In the Android app it uses the phone's own speech recognition (Capacitor plugin: the browser
// view inside the app has no speech API); in a browser it uses the Web Speech API where the
// browser has it (Chrome, Edge, Safari). Where neither exists the mic button is not shown.
import { Capacitor } from '@capacitor/core';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';

const native = Capacitor.isNativePlatform();
const WebSpeech = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
let webRec = null;
let nativeStop = null;

export const voiceSupported = () => native || Boolean(WebSpeech);

const language = () => (typeof navigator !== 'undefined' && navigator.language) || 'en-IN';

/** Listen once and return what was said ('' if nothing). Throws a readable Error. */
export async function listenOnce() {
  if (native) {
    const { available } = await SpeechRecognition.available();
    if (!available) throw new Error('Voice input is not available on this phone.');
    let perm = await SpeechRecognition.checkPermissions();
    if (perm.speechRecognition !== 'granted') perm = await SpeechRecognition.requestPermissions();
    if (perm.speechRecognition !== 'granted') throw new Error('Allow the microphone to search by voice.');
    // The phone's recogniser does not always answer when it stops without hearing anything, so the
    // result is whichever comes first: the words, "stopped listening" (+ a moment for the words),
    // a stop from the user, or 15 s.
    let stopped;
    let ended = false;
    const stoppedSignal = new Promise((r) => (stopped = r));
    nativeStop = () => {
      if (ended) return;
      ended = true;
      stopped('');
    };
    const sub = await SpeechRecognition.addListener('listeningState', (d) => {
      if (d && d.status === 'stopped') {
        ended = true;
        setTimeout(() => stopped(''), 1200);
      }
    });
    const words = SpeechRecognition.start({ language: language(), maxResults: 3, partialResults: false, popup: false })
      .then((res) => ((res && res.matches) || [])[0] || '')
      .catch((err) => {
        const m = String((err && err.message) || '');
        if (/no match|didn.t understand|no speech/i.test(m)) return '';
        throw new Error('Voice input did not work - try again.');
      });
    try {
      return await Promise.race([words, stoppedSignal, new Promise((r) => setTimeout(() => r(''), 15000))]);
    } finally {
      nativeStop = null;
      sub.remove();
    }
  }
  if (!WebSpeech) throw new Error('Voice input is not supported in this browser.');
  return new Promise((resolve, reject) => {
    const rec = new WebSpeech();
    webRec = rec;
    rec.lang = language();
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let said = '';
    let failed = null;
    rec.onresult = (e) => {
      said = Array.from(e.results)
        .map((r) => r[0].transcript)
        .join(' ');
    };
    rec.onerror = (e) => {
      failed =
        e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? 'Allow the microphone to search by voice.'
          : e.error === 'no-speech'
            ? 'Nothing heard - try again.'
            : e.error === 'network'
              ? 'Voice input needs an internet connection here.'
              : 'Voice input did not work - try again.';
    };
    rec.onend = () => {
      webRec = null;
      if (failed && !said) reject(new Error(failed));
      else resolve(said.trim());
    };
    rec.start();
  });
}

export function stopListening() {
  if (native) {
    // only while really listening: the phone's stop() never answers when it has already stopped,
    // and then blocks the next calls. Not awaited for the same reason.
    if (!nativeStop) return;
    nativeStop();
    SpeechRecognition.stop().catch(() => {});
  } else webRec?.stop();
}
