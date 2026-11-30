// Records travel history while it is switched on (Account -> Travel history -> Privacy) and GPS
// is running: places visited and routes travelled, saved on this device only. No screen of its own.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../hooks/AuthContext';
import { useLocation } from '../hooks/LocationContext';
import { useRegions } from '../hooks/useRegions';
import { createRecorder, guessMode } from '../location/travelRecorder';
import { deleteOlderThan, deleteTravel, encodePath, getTravel, listTravel, putTravel, readSettings } from '../offline/travelStore';
import { searchOffline } from '../search/placeSearch';
import { formatLatLng } from '../maps/geo';

/** A name for a spot: the nearest named place in the downloaded maps, else its coordinates. */
async function nameFor(lat, lng, regionIds) {
  try {
    if (regionIds.length) {
      const { results } = await searchOffline({ regionIds, origin: { lat, lng }, radiusM: 300, limit: 1 });
      const r = results[0];
      if (r) return { name: r.name, area: r.address || null };
    }
  } catch {
    /* no index: coordinates below */
  }
  return { name: formatLatLng(lat, lng, 4), area: null };
}

export default function TravelRecorder() {
  const { user } = useAuth();
  const { position, tracking, flight } = useLocation();
  const { regions } = useRegions(user?.id);
  const [settings, setSettings] = useState(() => (user ? readSettings(user.id) : null));
  const regionIds = useMemo(() => regions.filter((r) => r.search?.status === 'completed').map((r) => r.id), [regions]);
  const idsRef = useRef(regionIds);
  idsRef.current = regionIds;
  const recorder = useRef(null);

  useEffect(() => {
    const load = () => setSettings(user ? readSettings(user.id) : null);
    load();
    window.addEventListener('innermap:travel-settings', load);
    return () => window.removeEventListener('innermap:travel-settings', load);
  }, [user]);

  const on = Boolean(user && settings?.record);

  // start: close trips left open by the last session, and drop history older than the user keeps
  useEffect(() => {
    if (!user) return;
    (async () => {
      for (const r of await listTravel(user.id)) if (r.open) await putTravel({ ...r, open: false });
      await deleteOlderThan(user.id, settings?.keepDays || 0);
    })().catch(() => {});
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // one recorder while recording is on and GPS runs
  useEffect(() => {
    if (!on || !tracking) return undefined;
    const uid = user.id;
    const names = new Map(); // visit id -> { name, area }
    const saveVisit = async (v, final) => {
      if (!names.has(v.id)) names.set(v.id, await nameFor(v.lat, v.lng, idsRef.current));
      const n = names.get(v.id);
      await putTravel({ id: v.id, userId: uid, type: 'visit', start: v.start, end: v.end, lat: v.lat, lng: v.lng, name: n.name, area: n.area, open: !final });
    };
    const saveTrip = async (t, final) => {
      if (t.discard) return deleteTravel(t.id);
      const first = t.points[0];
      const lastPt = t.points[t.points.length - 1];
      const from = t.from?.visitId && names.has(t.from.visitId) ? names.get(t.from.visitId) : await nameFor(first[0], first[1], idsRef.current);
      const to = final ? await nameFor(lastPt[0], lastPt[1], idsRef.current) : null;
      const prev = await getTravel(t.id); // keeps a note or photos added while the trip was open
      return putTravel({
        ...(prev || {}),
        id: t.id,
        userId: uid,
        type: 'trip',
        mode: guessMode(t.km, t.end - t.start, t.maxKmh, t.flying),
        start: t.start,
        end: t.end,
        from: { name: from.name, area: from.area, lat: first[0], lng: first[1] },
        to: to ? { name: to.name, area: to.area, lat: lastPt[0], lng: lastPt[1] } : null,
        path: encodePath(t.points),
        km: Math.round(t.km * 100) / 100,
        maxKmh: Math.round(t.maxKmh),
        open: !final,
      });
    };
    const rec = createRecorder({
      onTrip: (t, final) => saveTrip(t, final).catch(() => {}),
      onVisit: (v, final) => saveVisit(v, final).catch(() => {}),
    });
    recorder.current = rec;
    const timer = setInterval(() => rec.flush(), 60000);
    const onHide = () => document.visibilityState === 'hidden' && rec.flush();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
      rec.stop();
      recorder.current = null;
    };
  }, [on, tracking, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (recorder.current && position && !position.restored) recorder.current.push(position, { flying: Boolean(flight?.flying) });
  }, [position]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
