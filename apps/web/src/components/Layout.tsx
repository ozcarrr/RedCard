import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext.tsx';
import { useFormat } from '../lib/format.ts';
import { LanguageSwitcher } from './LanguageSwitcher.tsx';
import { OffersNavLink } from './OffersNavLink.tsx';
import { WarningBanner } from './WarningBanner.tsx';

const PUBLIC_LINKS = [
  { to: '/players', key: 'nav.players' },
  { to: '/clubs', key: 'nav.clubs' },
  { to: '/transfers', key: 'nav.transfers' },
  { to: '/squads', key: 'nav.squads' },
  { to: '/fixtures', key: 'nav.fixtures' },
  { to: '/leaderboard', key: 'nav.leaderboard' },
] as const;

const PRIVATE_LINKS = [
  { to: '/squad', key: 'nav.mySquad' },
  { to: '/notes', key: 'nav.notes' },
  { to: '/predictions', key: 'nav.predictions' },
  { to: '/scout', key: 'nav.scout' },
] as const;

/** Page chrome shared by every route: the non-dismissible warning banner, header/nav and footer. */
export function Layout() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const fmt = useFormat();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  // Close the mobile menu on navigation.
  useEffect(() => setMenuOpen(false), [location.pathname]);

  const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'nav-link active' : 'nav-link');

  return (
    <>
      <WarningBanner />
      <header className="site-header">
        <div className="header-inner">
          <Link className="brand" to="/">
            <span className="card-icon" aria-hidden="true" />
            RedCard!
          </Link>
          <button
            type="button"
            className="menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <span aria-hidden="true">☰</span>
            <span className="visually-hidden">{t('nav.menu')}</span>
          </button>
          <nav id="main-nav" className={menuOpen ? 'main-nav open' : 'main-nav'} aria-label={t('nav.label')}>
            <ul className="nav-links">
              {PUBLIC_LINKS.map((l) => (
                <li key={l.to}>
                  <NavLink to={l.to} className={navClass}>
                    {t(l.key)}
                  </NavLink>
                </li>
              ))}
              {user &&
                PRIVATE_LINKS.map((l) => (
                  <li key={l.to}>
                    <NavLink to={l.to} className={navClass}>
                      {t(l.key)}
                    </NavLink>
                  </li>
                ))}
              {user && (
                <li>
                  <OffersNavLink className={navClass} />
                </li>
              )}
              {user?.role === 'admin' && (
                <li>
                  <NavLink to="/admin" className={navClass}>
                    {t('admin.nav')}
                  </NavLink>
                </li>
              )}
              <li>
                <NavLink to="/score-board" className={navClass}>
                  {t('nav.scoreBoard')}
                </NavLink>
              </li>
            </ul>
            <div className="nav-user">
              {user ? (
                <>
                  <NavLink to="/profile" className="user-chip" title={t('nav.profile')}>
                    <span className="user-name">{user.display_name || user.username}</span>
                    <span className="user-budget" aria-label={t('nav.budget')}>
                      {fmt.money(user.budget)}
                    </span>
                  </NavLink>
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => {
                      logout();
                      void navigate('/');
                    }}
                  >
                    {t('nav.logout')}
                  </button>
                </>
              ) : (
                <>
                  <NavLink to="/login" className={navClass}>
                    {t('nav.login')}
                  </NavLink>
                  <Link to="/register" className="btn btn-primary btn-small">
                    {t('nav.register')}
                  </Link>
                </>
              )}
              <LanguageSwitcher />
            </div>
          </nav>
        </div>
      </header>
      <main className="container" id="main">
        <Outlet />
      </main>
      <footer className="site-footer">
        {t('app.title')} · {t('footer.disclaimer')}
      </footer>
    </>
  );
}
