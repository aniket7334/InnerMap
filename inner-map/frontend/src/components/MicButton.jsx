// A round mic button: tap, say a place, and the words go into the field (onResult).
// Voice mode: a card slides up while listening (pulsing mic, "Listening…", then what was heard),
// with a short chime when listening starts, another when something was heard, and a low tone on
// an error. Tap outside the card, or Cancel, to stop.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import { listenOnce, stopListening, voiceSupported } from '../voice/voiceInput';
import { playVoiceTone } from '../voice/voiceTones';
import '../styles/voice-mode.css';

export default function MicButton({ onResult, className = '', label = 'Search by voice', size = 16 }) {
  // idle | listening | heard | error
  const [state, setState] = useState('idle');
  const [heard, setHeard] = useState('');
  const [msg, setMsg] = useState(null);
  const live = useRef(true);
  const cancelled = useRef(false); // closed by the user: no "didn't catch that" afterwards
  useEffect(() => {
    live.current = true; // (set again on every mount: React's development double start)
    return () => {
      live.current = false;
    };
  }, []);
  if (!voiceSupported()) return null;

  const close = () => {
    cancelled.current = true;
    if (state === 'listening') stopListening();
    setState('idle');
  };

  const start = async () => {
    cancelled.current = false;
    setMsg(null);
    setHeard('');
    setState('listening');
    await playVoiceTone('start'); // the chime first, so the mic does not hear it
    try {
      if (cancelled.current) return;
      const said = await listenOnce();
      if (!live.current || cancelled.current) return;
      if (said) {
        playVoiceTone('done');
        setHeard(said);
        setState('heard');
        // show what was heard for a moment, then search
        setTimeout(() => {
          if (!live.current) return;
          setState('idle');
          onResult(said);
        }, 650);
      } else {
        playVoiceTone('error');
        setMsg('Didn’t catch that. Tap the mic and try again.');
        setState('error');
      }
    } catch (err) {
      if (!live.current || cancelled.current) return;
      playVoiceTone('error');
      setMsg(err.message || 'Voice input did not work.');
      setState('error');
    }
  };

  const listening = state === 'listening';
  const card =
    state !== 'idle' &&
    createPortal(
      <>
        <div className="vm-backdrop" onClick={close} aria-hidden="true" />
        <div className={`vm-card vm-${state}`} role="dialog" aria-label="Voice search" aria-live="polite">
          <button type="button" className="vm-close" onClick={close} aria-label="Close voice search">
            <Icon name="close" size={18} />
          </button>
          <p className="vm-title">{listening ? 'Listening…' : state === 'heard' ? 'Searching for' : 'Voice search'}</p>
          <p className="vm-text">
            {listening ? 'Speak now - say a city, a place or an address' : state === 'heard' ? `“${heard}”` : msg}
          </p>
          <button
            type="button"
            className="vm-orb"
            onClick={listening ? close : start}
            aria-label={listening ? 'Stop listening' : 'Try again'}
          >
            <span className="vm-ring r1" aria-hidden="true" />
            <span className="vm-ring r2" aria-hidden="true" />
            <span className="vm-ring r3" aria-hidden="true" />
            <Icon name="mic" size={34} />
          </button>
          {listening && (
            <span className="vm-bars" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
          )}
          {state === 'error' && <p className="vm-hint">Tap the mic to try again</p>}
          {listening && (
            <button type="button" className="vm-cancel" onClick={close}>
              Cancel
            </button>
          )}
        </div>
      </>,
      document.body
    );

  return (
    <span className={`mic-wrap ${className}`}>
      <button
        type="button"
        className={`mic-btn ${listening ? 'listening' : ''}`}
        onClick={listening ? close : start}
        aria-label={listening ? 'Stop listening' : label}
        title={listening ? 'Listening… tap to stop' : label}
        aria-pressed={listening}
      >
        <Icon name="mic" size={size} />
      </button>
      {card}
    </span>
  );
}
