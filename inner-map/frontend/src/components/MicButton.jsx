// A round mic button: tap, say a place, and the words go into the field (onResult).
// While listening it pulses; a short message shows when nothing was heard or the mic is blocked.
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { listenOnce, stopListening, voiceSupported } from '../voice/voiceInput';

export default function MicButton({ onResult, className = '', label = 'Search by voice', size = 16 }) {
  const [listening, setListening] = useState(false);
  const [msg, setMsg] = useState(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true; // (set again on every mount: React's development double start)
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (!msg) return undefined;
    const t = setTimeout(() => setMsg(null), 3200);
    return () => clearTimeout(t);
  }, [msg]);
  if (!voiceSupported()) return null;

  const toggle = async () => {
    if (listening) {
      stopListening();
      setListening(false);
      return;
    }
    setMsg(null);
    setListening(true);
    try {
      const said = await listenOnce();
      if (!live.current) return;
      if (said) onResult(said);
      else setMsg('Nothing heard - try again.');
    } catch (err) {
      if (live.current) setMsg(err.message || 'Voice input did not work.');
    } finally {
      if (live.current) setListening(false);
    }
  };

  return (
    <span className={`mic-wrap ${className}`}>
      <button
        type="button"
        className={`mic-btn ${listening ? 'listening' : ''}`}
        onClick={toggle}
        aria-label={listening ? 'Stop listening' : label}
        title={listening ? 'Listening… tap to stop' : label}
        aria-pressed={listening}
      >
        <Icon name="mic" size={size} />
      </button>
      {(listening || msg) && (
        <span className="mic-msg" role="status">
          {listening ? 'Listening…' : msg}
        </span>
      )}
    </span>
  );
}
