// Flight reminder: airplane mode does not switch location off. Reminds the user to turn it off
//   - when airplane mode is switched on (Android app: the app hears it at once, even before
//     take-off; while the app is in the background Android shows a notification instead -
//     InnerMapSystemPlugin.java), and
//   - when the GPS shows the phone is in a flying aeroplane (location/flightDetect.js), which also
//     works on the website.
// InnerMap stops its own GPS at once; "Turn off location" opens the phone's Location settings
// (Android lets only the user flip that switch). After landing (airplane mode off) a short
// "Welcome back" card offers to turn location and GPS on again. Works offline.
import { useEffect, useRef, useState } from 'react';
import { useLocation } from '../hooks/LocationContext';
import {
  airplaneState,
  canOpenLocationSettings,
  isNativeApp,
  onAirplaneModeChange,
  openLocationSettings,
  requestNotificationPermission,
  setAirplaneReminder,
} from '../location/systemSettings';
import Icon from './Icon';

const PREF_KEY = 'innermap.flight-reminder'; // { never: true } | { snoozeUntil: ms }
const NOTIFY_ASKED_KEY = 'innermap.notify-asked';
const SNOOZE_MS = 30 * 60 * 1000;

function readPref() {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY)) || {};
  } catch {
    return {};
  }
}
function writePref(v) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(v));
  } catch {
    /* private window: lasts for this visit */
  }
}

const fmt = (n) => Math.round(n).toLocaleString();

export default function FlightReminder() {
  const { flight, tracking, stopTracking, startTracking } = useLocation();
  const [pref, setPref] = useState(readPref);
  // null | 'ask' (flying) | 'airplane' (airplane mode on) | 'done' | 'locoff' | 'back'
  const [step, setStep] = useState(null);
  const [opened, setOpened] = useState(false);
  const [locationOn, setLocationOn] = useState(null);
  const stepRef = useRef(step);
  stepRef.current = step;
  const trackingRef = useRef(tracking);
  trackingRef.current = tracking;

  const blocked = () => {
    const p = readPref();
    return p.never || (p.snoozeUntil && Date.now() < p.snoozeUntil);
  };

  // flying, from GPS speed / height
  useEffect(() => {
    if (flight?.flying && tracking && !blocked() && step === null) setStep('ask');
  }, [flight?.flying, tracking, step]); // eslint-disable-line react-hooks/exhaustive-deps

  // Android app: airplane mode switched on / off, and its state when the app opens or comes back
  useEffect(() => {
    if (!isNativeApp()) return undefined;
    const onChange = ({ on, locationOn: loc }) => {
      setLocationOn(loc);
      if (on) {
        if (trackingRef.current) stopTracking(); // InnerMap's own GPS off at once (remembered)
        if (loc && !blocked() && !['done', 'locoff'].includes(stepRef.current)) setStep('airplane');
      } else if (['airplane', 'done', 'locoff', 'ask'].includes(stepRef.current) || !loc) {
        setOpened(false);
        setStep('back');
      }
    };
    const unsubscribe = onAirplaneModeChange(onChange);
    const check = async () => {
      const s = await airplaneState();
      if (!s) return;
      setLocationOn(s.locationOn);
      // back from the Location settings: say when location is now off
      if (['done', 'airplane'].includes(stepRef.current) && !s.locationOn) setStep('locoff');
      else if (s.on && s.locationOn && stepRef.current === null && !blocked()) onChange(s);
    };
    check();
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    // the background notification needs permission on Android 13+: ask once, a little after start
    let t = null;
    try {
      if (!localStorage.getItem(NOTIFY_ASKED_KEY)) {
        t = setTimeout(() => {
          localStorage.setItem(NOTIFY_ASKED_KEY, '1');
          requestNotificationPermission();
        }, 6000);
      }
    } catch {
      /* storage unavailable */
    }
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(t);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // "Welcome back" goes away by itself
  useEffect(() => {
    if (step !== 'back' && step !== 'locoff') return undefined;
    const t = setTimeout(() => setStep(null), step === 'back' ? 20000 : 8000);
    return () => clearTimeout(t);
  }, [step]);

  if (!step) return null;

  const close = () => setStep(null);
  const notNow = () => {
    const next = { snoozeUntil: Date.now() + SNOOZE_MS };
    writePref(next);
    setPref(next);
    close();
  };
  const never = () => {
    const next = { never: true };
    writePref(next);
    setPref(next);
    setAirplaneReminder(false);
    close();
  };
  const turnOff = async () => {
    if (tracking) stopTracking(); // remembered: stays off until the user starts it again
    setOpened(await openLocationSettings());
    setStep('done');
  };

  const facts = [
    flight?.speedKmh != null ? `${fmt(flight.speedKmh)} km/h` : null,
    flight?.altitudeM != null ? `${fmt(flight.altitudeM)} m high` : null,
  ].filter(Boolean);
  const icon = { done: 'check', locoff: 'check', back: 'plane' }[step] || 'plane';

  let body;
  if (step === 'ask' || step === 'airplane') {
    body = (
      <>
        <strong id="flight-reminder-title">{step === 'airplane' ? 'Airplane mode is on' : 'You seem to be flying'}</strong>
        <p>
          {step === 'airplane' ? 'Your phone’s location is still on. ' : `Your location is on${facts.length ? ` (${facts.join(', ')})` : ''}. `}
          <b>Airplane mode does not turn location off.</b> Turn it off so no app can record where you are during the flight.
          {step === 'airplane' && ' InnerMap has stopped its own GPS.'}
        </p>
        <div className="flight-reminder-actions">
          <button type="button" className="btn btn-primary" onClick={turnOff}>
            <Icon name="locationOff" size={16} /> Turn off location
          </button>
          <button type="button" className="btn" onClick={notNow}>
            Not now
          </button>
        </div>
        <button type="button" className="flight-reminder-never" onClick={never}>
          Don't remind me again
        </button>
      </>
    );
  } else if (step === 'done') {
    body = (
      <>
        <strong id="flight-reminder-title">InnerMap's GPS is off</strong>
        {opened ? (
          <p>
            Now switch <b>Location</b> off on the settings screen that opened, then come back. Your downloaded maps still work.
          </p>
        ) : (
          <p>
            To switch the phone's location off too: <b>swipe down from the top of the screen and tap Location</b> (or Settings → Location → off).
          </p>
        )}
        <p className="flight-reminder-small">After landing, tap the location button (◎) to use GPS again.</p>
        <div className="flight-reminder-actions">
          {canOpenLocationSettings() && !opened && (
            <button type="button" className="btn btn-primary" onClick={async () => setOpened(await openLocationSettings())}>
              Open Location settings
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Done
          </button>
        </div>
      </>
    );
  } else if (step === 'locoff') {
    body = (
      <>
        <strong id="flight-reminder-title">Location is off</strong>
        <p>No app can find where you are now. Have a good flight! Your downloaded maps still work.</p>
        <div className="flight-reminder-actions">
          <button type="button" className="btn" onClick={close}>
            Done
          </button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        <strong id="flight-reminder-title">Welcome back</strong>
        <p>{locationOn === false ? 'Airplane mode is off. Turn location on to see where you are and get directions.' : 'Airplane mode is off. Use GPS again to see where you are?'}</p>
        <div className="flight-reminder-actions">
          {locationOn === false ? (
            <button type="button" className="btn btn-primary" onClick={async () => (await openLocationSettings(), close())}>
              <Icon name="crosshair" size={16} /> Turn location on
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => (startTracking(), close())}>
              <Icon name="crosshair" size={16} /> Use GPS
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Later
          </button>
        </div>
      </>
    );
  }

  return (
    <div className={`flight-reminder ${step === 'back' || step === 'locoff' ? 'calm' : ''}`} role="alertdialog" aria-labelledby="flight-reminder-title" aria-live="assertive">
      <div className="flight-reminder-icon" aria-hidden="true">
        <Icon name={icon} size={22} />
      </div>
      <div className="flight-reminder-body">{body}</div>
    </div>
  );
}
