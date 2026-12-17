import { ReactNode, useEffect, useRef } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';

export function Shell({ children, title }: { children: ReactNode; title?: string }): JSX.Element {
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    document.title = title ? `${title} · WakeMate` : 'WakeMate';
    return () => { document.title = 'WakeMate'; };
  }, [title]);
  useEffect(() => {
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="app">
      <header className="app-header">
        <Link to="/" className="brand" aria-label="WakeMate home">
          <img className="brand-icon" src="/icons/icon-192.png" alt="" aria-hidden="true" width={28} height={28} />
          <span className="brand-name">WakeMate</span>
        </Link>
        <nav className="app-nav" aria-label="Main">
          <NavLink to="/" end>Wake</NavLink>
          <NavLink to="/install">Install</NavLink>
          <NavLink to="/settings">Settings</NavLink>
        </nav>
      </header>
      <main className="app-main" ref={main} tabIndex={-1} aria-label={title ?? 'Wake'}>
        <h1 className={title ? 'page-title' : 'visually-hidden'}>{title ?? 'Wake'}</h1>
        {children}
      </main>
    </div>
  );
}
