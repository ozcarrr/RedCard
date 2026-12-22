import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  acceptOffer,
  getOffers,
  notifyOffersChanged,
  OFFER_STATUSES,
  rejectOffer,
  withdrawOffer,
  type OfferBox,
  type OfferStatus,
  type TransferOffer,
} from '../api/offers.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { PositionTag } from '../components/Football.tsx';
import { Pagination } from '../components/Pagination.tsx';
import { Alert, Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useFormat } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';

export function OffersPage() {
  const { t } = useTranslation();
  const { user, refresh, setUser } = useAuth();
  const [box, setBox] = useState<OfferBox>('in');
  const [status, setStatus] = useState<OfferStatus | 'all'>('all');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const offers = useAsync((signal) => getOffers({ box, status, page }, signal), [box, status, page]);

  function afterChange(msg: string, budget?: number | null) {
    setNotice(msg);
    offers.reload();
    notifyOffersChanged();
    if (user && typeof budget === 'number') setUser({ ...user, budget });
    void refresh();
  }

  return (
    <>
      <h1>{t('offers.title')}</h1>
      <p className="muted">{t('offers.intro')}</p>

      <div className="tabs" role="group" aria-label={t('offers.boxLabel')}>
        {(['in', 'out'] as const).map((b) => (
          <button
            key={b}
            type="button"
            className={box === b ? 'tab active' : 'tab'}
            aria-pressed={box === b}
            onClick={() => {
              setBox(b);
              setPage(1);
              setNotice(null);
            }}
          >
            {t(`offers.tabs.${b}`)}
          </button>
        ))}
      </div>

      <div className="form-row offers-filter">
        <div className="field">
          <label htmlFor="offers-status">{t('offers.statusFilter')}</label>
          <select
            id="offers-status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as OfferStatus | 'all');
              setPage(1);
            }}
          >
            <option value="all">{t('offers.statusAll')}</option>
            {OFFER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`offers.status.${s}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {notice && <Alert kind="success">{notice}</Alert>}
      {offers.status === 'error' && <ErrorMessage error={offers.error} onRetry={offers.reload} />}
      {offers.status === 'loading' && !offers.data && <Loading />}
      {offers.data &&
        (offers.data.items.length === 0 ? (
          <Empty>{t(box === 'in' ? 'offers.noneIn' : 'offers.noneOut')}</Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{t('offers.col.player')}</th>
                    <th scope="col">{t(box === 'in' ? 'offers.col.from' : 'offers.col.to')}</th>
                    <th scope="col" className="num">
                      {t('offers.col.amount')}
                    </th>
                    <th scope="col">{t('offers.col.status')}</th>
                    <th scope="col">{t('offers.col.date')}</th>
                    <th scope="col">
                      <span className="visually-hidden">{t('offers.col.actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {offers.data.items.map((o) => (
                    <OfferRow key={o.id} offer={o} box={box} onChanged={afterChange} />
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={offers.data.page}
              pageSize={offers.data.page_size}
              total={offers.data.total}
              onPage={setPage}
            />
          </>
        ))}
    </>
  );
}

export function OfferStatusBadge({ status }: { status: OfferStatus }) {
  const { t } = useTranslation();
  return <span className={`chip chip-offer-${status}`}>{t(`offers.status.${status}`)}</span>;
}

function OfferRow({
  offer,
  box,
  onChanged,
}: {
  offer: TransferOffer;
  box: OfferBox;
  onChanged: (msg: string, budget?: number | null) => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const name = offer.player.display_name;
  const counterpart = box === 'in' ? offer.from_manager : offer.to_manager;
  const amount = fmt.money(offer.amount);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setConfirming(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const accept = () =>
    run(async () => {
      const res = await acceptOffer(offer.id);
      onChanged(t('offers.acceptedMsg', { name, amount }), res.budget);
    });
  const reject = () =>
    run(async () => {
      await rejectOffer(offer.id);
      onChanged(t('offers.rejectedMsg', { name }));
    });
  const withdraw = () =>
    run(async () => {
      await withdrawOffer(offer.id);
      onChanged(t('offers.withdrawnMsg', { name }));
    });

  let actions = null;
  if (offer.status === 'pending') {
    if (box === 'in' && confirming) {
      actions = (
        <span className="button-row">
          <button type="button" className="btn btn-small btn-primary" disabled={busy} onClick={accept}>
            {busy ? t('common.working') : t('offers.confirmAccept', { amount: fmt.moneyCompact(offer.amount) })}
          </button>
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => setConfirming(false)}>
            {t('common.cancel')}
          </button>
        </span>
      );
    } else if (box === 'in') {
      actions = (
        <span className="button-row">
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            aria-label={t('offers.acceptLabel', { name })}
            onClick={() => setConfirming(true)}
          >
            {t('offers.accept')}
          </button>
          <button
            type="button"
            className="btn btn-small btn-ghost-dark"
            disabled={busy}
            aria-label={t('offers.rejectLabel', { name })}
            onClick={reject}
          >
            {t('offers.reject')}
          </button>
        </span>
      );
    } else {
      actions = (
        <button
          type="button"
          className="btn btn-small btn-ghost-dark"
          disabled={busy}
          aria-label={t('offers.withdrawLabel', { name })}
          onClick={withdraw}
        >
          {busy ? t('common.working') : t('offers.withdraw')}
        </button>
      );
    }
  }

  return (
    <tr>
      <td>
        <Link to={`/players/${offer.player.id}`}>{name}</Link>{' '}
        {offer.player.position && <PositionTag position={offer.player.position} />}
        {offer.message && <p className="offer-message">“{offer.message}”</p>}
        {error !== null && <ErrorMessage error={error} />}
      </td>
      <td>{counterpart ? counterpart.display_name : '—'}</td>
      <td className="num">
        <strong>{amount}</strong>
        <br />
        <span className="muted small">{t('offers.marketValue', { value: fmt.moneyCompact(offer.player.market_value) })}</span>
      </td>
      <td>
        <OfferStatusBadge status={offer.status} />
        {box === 'out' && offer.decline_reason && (
          <p className="muted small">{t(`offers.declineReason.${offer.decline_reason}`)}</p>
        )}
      </td>
      <td className="small">{fmt.dateTime(offer.decided_at ?? offer.created_at)}</td>
      <td className="actions">{actions}</td>
    </tr>
  );
}
