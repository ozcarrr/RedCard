import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation } from 'react-router';
import { getOfferSummary, OFFERS_CHANGED_EVENT } from '../api/offers.ts';

/**
 * "Offers" nav link with a badge for pending offers received. The count is refreshed
 * on navigation and whenever an offer changes (OFFERS_CHANGED_EVENT); no polling.
 */
export function OffersNavLink({ className }: { className: (s: { isActive: boolean }) => string }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [pending, setPending] = useState(0);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener(OFFERS_CHANGED_EVENT, bump);
    return () => window.removeEventListener(OFFERS_CHANGED_EVENT, bump);
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    getOfferSummary(ctrl.signal)
      .then((s) => setPending(s.pending_in))
      .catch(() => {
        // The badge is a nicety: on any error just hide it.
        if (!ctrl.signal.aborted) setPending(0);
      });
    return () => ctrl.abort();
  }, [pathname, tick]);

  return (
    <NavLink to="/offers" className={className}>
      {t('nav.offers')}
      {pending > 0 && (
        <>
          <span className="nav-count" aria-hidden="true">
            {pending}
          </span>
          <span className="visually-hidden">{t('offers.pendingCount', { count: pending })}</span>
        </>
      )}
    </NavLink>
  );
}
