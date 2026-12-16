import { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

export function Shell({ children, title }: { children: ReactNode; title?: string }): JSX.Element {
  const location = useLocation();
  return (
    <div className="app">
      <header className="app-header">
        <Link to="/" className="brand" aria-label="WakeMate home">
          <span className="brand-mark" aria-hidden="true" />
          <span className="brand-name">WakeMate</span>
        </Link>
        <nav className="app-nav" aria-label="Main">
          <Link to="/" className={location.pathname === '/' ? 'active' : ''}>
            Wake
          </Link>
          <Link to="/install" className={location.pathname === '/install' ? 'active' : ''}>
            Install
          </Link>
          <Link to="/settings" className={location.pathname === '/settings' ? 'active' : ''}>
            Settings
          </Link>
        </nav>
      </header>
      <main className="app-main">
        {title ? <h1 className="page-title">{title}</h1> : null}
        {children}
      </main>
    </div>
  );
}
