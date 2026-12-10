// Public "delete your account" page (/delete-account). Google Play asks for this web link
// (App content -> Data deletion) so people can delete their account without the app installed.
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import DeleteAccountCard from '../components/DeleteAccountCard';

export default function DeleteAccountPage() {
  const { isAuthenticated } = useAuth();
  return (
    <main className="legal-page">
      <article className="legal-card">
        <header>
          <h1>Delete your InnerMap account</h1>
          <p className="legal-updated">You can do this in the app (Account → Privacy) or here.</p>
        </header>
        <h2>What is deleted</h2>
        <ul>
          <li>Your account: name, email and password.</li>
          <li>Everything saved with it on our server: saved places, the list of downloaded maps, imported layers, settings and travel history backups.</li>
        </ul>
        <p>
          Deletion is immediate and permanent; nothing is kept. Offline maps and trips stored on a phone are removed from that
          phone when you delete the account in the app there, or when you uninstall the app.
        </p>
        {isAuthenticated ? (
          <DeleteAccountCard />
        ) : (
          <div className="legal-cta">
            <p>Log in to the account you want to delete, then you come back here to confirm.</p>
            <Link to="/login" state={{ from: '/delete-account' }} className="btn btn-primary">
              Log in to delete my account
            </Link>
            <p className="legal-small">
              Forgot your password? <Link to="/forgot-password">Reset it</Link> first.
            </p>
          </div>
        )}
        <p className="legal-small">
          See also the <Link to="/privacy-policy">privacy policy</Link>.
        </p>
      </article>
    </main>
  );
}
