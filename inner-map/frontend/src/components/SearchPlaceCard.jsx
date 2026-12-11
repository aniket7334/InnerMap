// Small place card for a picked search result (Earth and 2D map), like Google Maps: the name,
// what and where it is, how far away, a strip of photos and big buttons - Directions (from your
// location to this place), Save and Share. The page shows a red pin on the place while it is open.
// Photos: the place's own photo (Wikipedia) and photos of famous places around it (Wikidata +
// Wikimedia Commons), online only.
import { useEffect, useState } from 'react';
import Icon from './Icon';
import { useLocation } from '../hooks/LocationContext';
import { fetchWikiByName } from '../globe/placeInfo';
import { fetchPlacePhotos, searchKey, thumbUrl } from '../globe/placePhotos';
import { distanceMeters, formatDistance } from '../maps/geo';
import '../styles/placecard.css';

// how far around the place to look for photos (km): wider for a city than for a building
const radiusFor = (place) =>
  place.bounds ? Math.min(20, Math.max(1.5, (place.bounds.north - place.bounds.south) * 40)) : /city|town|village|state|country/i.test(place.type || '') ? 10 : 1.5;

export default function SearchPlaceCard({ place, online, onClose, onDirections, onSave, onOpenPhoto }) {
  const { position } = useLocation();
  const [photos, setPhotos] = useState(null); // null = loading
  const [saved, setSaved] = useState(false);
  const [shared, setShared] = useState('');
  const [big, setBig] = useState(null); // photo shown large (when the page has no photo viewer)

  useEffect(() => {
    let live = true;
    setSaved(false);
    setBig(null);
    if (!online) {
      setPhotos([]);
      return undefined;
    }
    setPhotos(null);
    const name = (place.name || '').split(',')[0];
    const own = fetchWikiByName({ name: place.name, lat: place.lat, lng: place.lng, bounds: place.bounds }).catch(() => null);
    const near = fetchPlacePhotos(searchKey(place.lat, place.lng, radiusFor(place))).catch(() => []);
    Promise.all([own, near]).then(([w, list]) => {
      if (!live) return;
      const out = [];
      if (w?.photo) out.push({ id: 'own', title: name, src: w.thumb || w.photo, large: w.photo });
      // the place itself first (same name, unless its photo is already in), then the nearest famous places
      const sorted = [...list]
        .filter((p) => !(w?.photo && p.title === name))
        .sort((a, b) => (b.title === name) - (a.title === name) || distanceMeters(place.lat, place.lng, a.lat, a.lng) - distanceMeters(place.lat, place.lng, b.lat, b.lng));
      for (const p of sorted) {
        if (out.length >= 12) break;
        out.push({ ...p, src: thumbUrl(p.file, 360), large: thumbUrl(p.file, 1280) });
      }
      setPhotos(out);
    });
    return () => {
      live = false;
    };
  }, [place, online]);

  const away = position ? distanceMeters(position.lat, position.lng, place.lat, place.lng) : null;
  const sub = [place.type, place.address].filter(Boolean).join(' · ');

  const share = async () => {
    const url = `https://www.openstreetmap.org/?mlat=${place.lat.toFixed(5)}&mlon=${place.lng.toFixed(5)}#map=17/${place.lat.toFixed(5)}/${place.lng.toFixed(5)}`;
    const text = `${place.name}${place.address ? `, ${place.address}` : ''}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: place.name, text, url });
        return;
      }
      await navigator.clipboard.writeText(`${text} ${url}`);
      setShared('Link copied');
    } catch {
      setShared('');
    }
    setTimeout(() => setShared(''), 2500);
  };

  return (
    <section className="spc" role="dialog" aria-label={place.name}>
      <span className="spc-handle" aria-hidden="true" />
      <div className="spc-head">
        <div className="spc-title">
          <h2>{place.name}</h2>
          {sub && <p className="spc-sub">{sub}</p>}
          {away != null && (
            <p className="spc-away">
              <Icon name="navigation" size={13} /> {formatDistance(away)} away
            </p>
          )}
        </div>
        <button type="button" className="spc-close" onClick={onClose} aria-label="Close">
          <Icon name="close" size={18} />
        </button>
      </div>

      <div className="spc-actions">
        <button type="button" className="spc-btn primary" onClick={() => onDirections(place)}>
          <Icon name="route2" size={18} /> Directions
        </button>
        {onSave && (
          <button
            type="button"
            className="spc-btn"
            aria-pressed={saved}
            onClick={async () => {
              if (await onSave(place)) setSaved(true);
            }}
          >
            <Icon name={saved ? 'check' : 'pin'} size={17} /> {saved ? 'Saved' : 'Save'}
          </button>
        )}
        <button type="button" className="spc-btn" onClick={share}>
          <Icon name="external" size={17} /> {shared || 'Share'}
        </button>
      </div>

      {online && (photos == null || photos.length > 0) && (
        <ul className="spc-photos" aria-label="Photos">
          {photos == null
            ? [0, 1, 2].map((i) => <li key={i} className="spc-ph-skel" aria-hidden="true" />)
            : photos.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => (onOpenPhoto && p.file ? onOpenPhoto(p) : setBig(p))} title={p.title}>
                    <img src={p.src} alt={p.title} loading="lazy" referrerPolicy="no-referrer" />
                    {p.id !== 'own' && <span>{p.title}</span>}
                  </button>
                </li>
              ))}
        </ul>
      )}
      {!online && <p className="spc-note">Photos need an internet connection.</p>}

      {big && (
        <div className="spc-viewer" role="dialog" aria-label={big.title} onClick={() => setBig(null)}>
          <img src={big.large} alt={big.title} referrerPolicy="no-referrer" />
          <p>{big.title}</p>
          <button type="button" className="spc-viewer-close" aria-label="Close photo">
            <Icon name="close" size={20} />
          </button>
        </div>
      )}
    </section>
  );
}
