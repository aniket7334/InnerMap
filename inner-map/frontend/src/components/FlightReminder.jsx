// Flight reminder: when the GPS shows the phone is in a flying aeroplane (location/flightDetect.js)
// while location is on, remind the user that airplane mode does not switch location off, and
// offer to turn it off: InnerMap stops its own GPS at once, and in the Android app the phone's
// Location settings open (Android lets only the user flip that switch). Works offline.
import { useEffect, useState } from 'react';
import { useLocation } from '../hooks/LocationContext';
import { canOpenLocationSettings, openLocationSettings } from '../location/systemSettings';
import Icon from './Icon';

const PREF_KEY = 'innermap.flight-reminder'; // { never: true } | { snoozeUntil: ms }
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
  const { flight, tracking, stopTracking } = useLocation();
  const [pref, setPref] = useState(readPref);
  const [step, setStep] = useState(null); // null | 'ask' | 'done'
  const [opened, setOpened] = useState(false);

  const snoozed = pref.never || (pref.snoozeUntil && Date.now() < pref.snoozeUntil);
  useEffect(() => {
    if (flight?.flying && tracking && !snoozed && step === null) setStep('ask');
  }, [flight?.flying, tracking, snoozed, step]);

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
    close();
  };
  const turnOff = async () => {
    stopTracking(); // remembered: stays off until the user starts it again
    setOpened(await openLocationSettings());
    setStep('done');
  };

  const facts = [
    flight?.speedKmh != null ? `${fmt(flight.speedKmh)} km/h` : null,
    flight?.altitudeM != null ? `${fmt(flight.altitudeM)} m high` : null,
  ].filter(Boolean);

  return (
    <div className="flight-reminder" role="alertdialog" aria-labelledby="flight-reminder-title" aria-live="assertive">
      <div className="flight-reminder-icon" aria-hidden="true">
        <Icon name={step === 'done' ? 'check' : 'plane'} size={22} />
      </div>
      {step === 'ask' ? (
        <div className="flight-reminder-body">
          <strong id="flight-reminder-title">You seem to be flying</strong>
          <p>
            Your location is on{facts.length ? ` (${facts.join(', ')})` : ''}. <b>Airplane mode does not turn location off.</b> Turn it off so no app can
            record where you are during the flight.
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
        </div>
      ) : (
        <div className="flight-reminder-body">
          <strong id="flight-reminder-title">InnerMap's GPS is off</strong>
          {opened ? (
            <p>Now switch <b>Location</b> off on the settings screen that opened, then come back. Your downloaded maps still work.</p>
          ) : canOpenLocationSettings() ? (
            <p>
              Switch the phone's location off: <b>swipe down from the top of the screen and tap Location</b> (or Settings → Location → off).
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
        </div>
      )}
    </div>
  );
}
