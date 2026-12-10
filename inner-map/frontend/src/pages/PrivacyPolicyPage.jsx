// Public privacy policy (/privacy-policy). Google Play needs its URL (App content -> Privacy policy).
// Keep it true to what the app does: update it whenever data handling changes.
import { Link } from 'react-router-dom';

const UPDATED = '10 December 2026';
// Optional contact address for privacy questions, set at build time (VITE_CONTACT_EMAIL).
const CONTACT = import.meta.env.VITE_CONTACT_EMAIL || '';

export default function PrivacyPolicyPage() {
  return (
    <main className="legal-page">
      <article className="legal-card">
        <header>
          <h1>Privacy policy</h1>
          <p className="legal-updated">InnerMap · last updated {UPDATED}</p>
        </header>

        <p>
          InnerMap is a map app with a 3D Earth, offline maps and directions. This page explains what data the InnerMap app
          and website use, why, and how you can delete it. InnerMap shows no ads, does not sell data and uses no analytics or
          tracking tools.
        </p>

        <h2>Your account</h2>
        <p>
          To create an account we store your <strong>name</strong>, <strong>email address</strong> and your
          <strong> password</strong> as a one-way hash (never the password itself). On the website you can also sign in
          with Google; Google then shares your name and email with us.
        </p>

        <h2>What you save</h2>
        <p>
          When you are signed in, we store what you choose to save so it is available on your devices: saved places, the
          list of maps you downloaded (area, zoom levels, size), map layers you import, and your app settings (map style,
          text size).
        </p>

        <h2>Location</h2>
        <p>
          With your permission the app uses your device&apos;s location to show you on the map, for directions and
          navigation, and for nearby places and weather. Your position is used on the device. It is sent to our server only
          when you save a place, or when you turn on <em>Back up GPS points</em> for travel history (off by default). Travel
          history, notes and photos you add to trips stay on your device unless you turn that backup on.
        </p>

        <h2>Microphone</h2>
        <p>
          Voice search and spoken destinations use your phone&apos;s speech recognition service (on Android, provided by
          Google). InnerMap receives only the recognised text; it does not record or store audio.
        </p>

        <h2>Map, search and weather services</h2>
        <p>
          To show maps and answer searches, the app requests data from map services: map tiles and imagery
          (OpenStreetMap, OpenFreeMap, Esri, Sentinel-2, terrain tiles), place search and routing (OpenStreetMap
          Nominatim and routing servers), weather (Open-Meteo) and place facts and photos (Wikipedia, Wikidata, Wikimedia
          Commons). These services receive the area or search you request and your IP address, as with any website. Maps
          you download are stored on your device so they work offline.
        </p>

        <h2>Storage and security</h2>
        <p>
          Account data is kept on InnerMap&apos;s cloud server and database and is always sent over an encrypted (HTTPS)
          connection. Data saved for offline use stays in the app&apos;s storage on your device.
        </p>

        <h2>Keeping and deleting your data</h2>
        <p>
          We keep your account data until you delete your account. You can delete it at any time in the app
          (<em>Account → Privacy → Delete account</em>) or on the web at <Link to="/delete-account">Delete your account</Link>.
          This immediately deletes your account and everything saved with it from our server. Data on your device is removed
          when you uninstall the app.
        </p>

        <h2>Children</h2>
        <p>InnerMap is not directed at children under 13 and we do not knowingly collect their data.</p>

        <h2>Changes</h2>
        <p>If this policy changes, we update this page and the date at the top.</p>

        <h2>Contact</h2>
        <p>
          {CONTACT ? (
            <>
              Questions about privacy: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
            </>
          ) : (
            'Questions about privacy: use the contact details on the InnerMap Google Play page.'
          )}
        </p>
      </article>
    </main>
  );
}
