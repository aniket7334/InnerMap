// Notices that the phone is in a flying aeroplane, from the GPS fixes alone (works offline).
//
// No car, train or bike goes this fast or this high, so either of these means "flying":
//   - speed of 250 km/h or more in 3 readings in a row, or
//   - height of 3,000 m or more in 3 readings in a row while moving at 100 km/h or more
//     (the speed condition keeps towns high in the mountains - Leh is at 3,500 m - from counting).
// The speed comes from the GPS itself; where the phone does not report it, it is worked out from
// the distance between two fixes (only when that distance is clearly more than the GPS error).
import { distanceMeters } from '../maps/geo';

export const FLIGHT_SPEED_KMH = 250;
export const FLIGHT_ALTITUDE_M = 3000;
export const FLIGHT_ALTITUDE_MIN_SPEED_KMH = 100;
export const FLIGHT_READINGS = 3;
const MAX_ACCURACY_M = 300; // rougher fixes (Wi-Fi / mobile network estimates) are not used

/** A detector: feed it every live fix; it answers { flying, speedKmh, altitudeM }. */
export function createFlightDetector() {
  let prev = null;
  let speedRun = 0;
  let altitudeRun = 0;
  let flying = false;

  return function update(p) {
    if (!p || p.restored || !(p.accuracy <= MAX_ACCURACY_M)) return { flying, speedKmh: null, altitudeM: null };
    let mps = Number.isFinite(p.speed) ? p.speed : null;
    if (mps === null && prev && p.timestamp > prev.timestamp) {
      const dt = (p.timestamp - prev.timestamp) / 1000;
      const d = distanceMeters(prev.lat, prev.lng, p.lat, p.lng);
      if (dt >= 0.5 && dt <= 120 && d > 2 * Math.max(p.accuracy, prev.accuracy)) mps = d / dt;
    }
    prev = p;
    const speedKmh = mps === null ? null : mps * 3.6;
    const altitudeM = Number.isFinite(p.altitude) && (p.altitudeAccuracy == null || p.altitudeAccuracy <= 300) ? p.altitude : null;

    speedRun = speedKmh !== null && speedKmh >= FLIGHT_SPEED_KMH ? speedRun + 1 : 0;
    altitudeRun =
      altitudeM !== null && altitudeM >= FLIGHT_ALTITUDE_M && speedKmh !== null && speedKmh >= FLIGHT_ALTITUDE_MIN_SPEED_KMH ? altitudeRun + 1 : 0;
    if (speedRun >= FLIGHT_READINGS || altitudeRun >= FLIGHT_READINGS) flying = true;
    // landed: slow and low again for a while
    else if (flying && speedKmh !== null && speedKmh < 60 && (altitudeM === null || altitudeM < 1500)) flying = false;
    return { flying, speedKmh, altitudeM };
  };
}
