import { Link, Outlet } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import StatusBadge from '../components/StatusBadge';
import Icon from '../components/Icon';

export default function PublicLayout() {
  const { isAuthenticated } = useAuth();
  return (
    <div className="public-shell">
      <header className="public-header">
        <Link to="/" className="brand">
          <img src="/icons/logo.svg" alt="" width="32" height="32" />
          <span>Inner Map</span>
        </Link>
        <nav className="public-nav">
          <StatusBadge />
          {isAuthenticated ? (
            <Link to="/" className="pub-btn pub-btn-primary">
              <Icon name="globe" size={16} />
              <span>Open app</span>
            </Link>
          ) : (
            <>
              <Link to="/login" className="pub-btn pub-btn-ghost">
                <Icon name="user" size={15} />
                <span>Log in</span>
              </Link>
              <Link to="/register" className="pub-btn pub-btn-primary">
                <Icon name="plus" size={15} />
                <span>Create account</span>
              </Link>
            </>
          )}
        </nav>
      </header>
      <Outlet />
    </div>
  );
}
