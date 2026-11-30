// Turns live GPS fixes into travel history: visits (places where you stayed) and trips (the way
// between them). Pure logic, no storage - TravelRecorder.jsx saves what this reports.
//
//   visit  you stayed within 150 m of one spot for 10 minutes or more
//   trip   you moved: the path is kept as points at least 15 m apart (enough to draw the route,
//          tiny to store); trips shorter than 300 m (walking around a building) are dropped
import { distanceMeters } from '../maps/geo';

export const STAY_RADIUS_M = 150;
export const STAY_MIN_MS = 10 * 60 * 1000;
export const POINT_EVERY_M = 15;
export const MIN_TRIP_M = 300;
const MAX_ACCURACY_M = 60;

const id = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Travel mode from the average speed (km/h) - shown as a label, never used for anything else. */
export function guessMode(km, ms, maxKmh, flying) {
  const hours = ms / 3600000;
  const avg = hours > 0 ? km / hours : 0;
  if (flying || avg > 200 || maxKmh > 300) return 'flight';
  if (avg < 6.5 && maxKmh < 15) return 'foot';
  if (avg < 20 && maxKmh < 32) return 'bike';
  return 'road';
}

/**
 * createRecorder({ onTrip, onVisit }) -> { push(fix, { flying }), flush(), state }
 * onTrip(trip, final) / onVisit(visit, final): called when something should be saved
 * (final = finished; otherwise an in-progress copy, so nothing is lost if the app closes).
 */
export function createRecorder({ onTrip, onVisit, restore = null }) {
  let anchor = null; // { lat, lng, t } - where we may be staying
  let visit = null; // the visit in progress
  let trip = restore?.trip || null; // { id, start, points: [[lat,lng]], km, maxKmh, from, flying }
  let last = null;

  const startTrip = (p, from) => {
    trip = { id: id(), start: p.timestamp, end: p.timestamp, points: [[p.lat, p.lng]], km: 0, maxKmh: 0, from, flying: false };
  };
  const finishTrip = (endAt, to) => {
    if (!trip) return;
    const metres = trip.km * 1000;
    if (metres >= MIN_TRIP_M && trip.points.length >= 2) onTrip({ ...trip, end: endAt, to }, true);
    else if (trip.saved) onTrip({ ...trip, discard: true }, true); // an in-progress copy of a too-short trip
    trip = null;
  };

  function push(p, { flying = false } = {}) {
    if (!p || p.restored) return;
    if (!(p.accuracy <= MAX_ACCURACY_M) && !flying) return; // rough fixes would draw zig-zags
    const pt = { lat: p.lat, lng: p.lng, t: p.timestamp };
    const moved = !anchor || distanceMeters(anchor.lat, anchor.lng, pt.lat, pt.lng) > STAY_RADIUS_M;

    if (moved) {
      // moving: a visit in progress ends here, a trip starts (or goes on)
      if (visit) {
        onVisit({ ...visit, end: last?.t ?? visit.end }, true);
        const from = { name: visit.name || null, lat: visit.lat, lng: visit.lng, visitId: visit.id };
        visit = null;
        startTrip(last ? { lat: last.lat, lng: last.lng, timestamp: last.t } : p, from);
      }
      anchor = pt;
      if (!trip) startTrip(p, null);
    }

    if (trip && !visit) {
      const prev = trip.points[trip.points.length - 1];
      const d = distanceMeters(prev[0], prev[1], pt.lat, pt.lng);
      if (d >= POINT_EVERY_M) {
        trip.points.push([pt.lat, pt.lng]);
        trip.km += d / 1000;
      }
      trip.end = pt.t;
      const kmh = Number.isFinite(p.speed) ? p.speed * 3.6 : last ? (distanceMeters(last.lat, last.lng, pt.lat, pt.lng) / Math.max(1, (pt.t - last.t) / 1000)) * 3.6 : 0;
      if (kmh > trip.maxKmh && kmh < 1200) trip.maxKmh = kmh;
      if (flying) trip.flying = true;
      // where the trip stood when we arrived near the anchor (a stay cuts the trip back to here)
      if (moved) trip.mark = { idx: trip.points.length, km: trip.km };
    }

    if (!moved && !visit && pt.t - anchor.t >= STAY_MIN_MS) {
      // stayed 10 minutes: that is a visit. The trip ended when we arrived (GPS wobble while
      // standing still is not part of it).
      if (trip?.mark) {
        trip.points = trip.points.slice(0, trip.mark.idx);
        trip.km = trip.mark.km;
      }
      finishTrip(anchor.t, { lat: anchor.lat, lng: anchor.lng });
      visit = { id: id(), start: anchor.t, end: pt.t, lat: anchor.lat, lng: anchor.lng };
      onVisit(visit, false);
    } else if (visit) {
      visit.end = pt.t;
    }
    last = pt;
  }

  /** Save the trip in progress (called every so often and when the app goes to the background). */
  function flush() {
    if (trip && trip.km * 1000 >= MIN_TRIP_M) {
      trip.saved = true;
      onTrip({ ...trip }, false);
    }
    if (visit) onVisit({ ...visit }, false);
  }

  /** GPS switched off / app closing: finish what is open. */
  function stop() {
    if (visit) onVisit({ ...visit }, true);
    visit = null;
    finishTrip(last?.t ?? Date.now(), last ? { lat: last.lat, lng: last.lng } : null);
    anchor = null;
    last = null;
  }

  return { push, flush, stop };
}
