import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  createOffer,
  getOfferEligibility,
  notifyOffersChanged,
  OFFER_MESSAGE_MAX,
  withdrawOffer,
  type OfferEligibility,
} from '../api/offers.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { useFormat } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';
import { Alert, ErrorMessage } from './Status.tsx';

/**
 * "Make an offer" on the player page. Only shown when the player is in another
 * manager's squad that can take offers (GET /api/offers/players/:id).
 */
export function MakeOfferPanel({ playerId, marketValue }: { playerId: number; marketValue: number }) {
  const eligibility = useAsync((signal) => getOfferEligibility(playerId, signal), [playerId]);
  const data = eligibility.data;
  if (!data || data.in_my_squad) return null;
  if (!data.pending_offer && data.owners.length === 0) return null;
  return <OfferPanelBody key={playerId} data={data} marketValue={marketValue} onChanged={eligibility.reload} />;
}

function OfferPanelBody({
  data,
  marketValue,
  onChanged,
}: {
  data: OfferEligibility;
  marketValue: number;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const { user } = useAuth();
  const [ownerId, setOwnerId] = useState(data.owners.length === 1 ? String(data.owners[0]!.id) : '');
  const [amount, setAmount] = useState(marketValue > 0 ? String(marketValue) : '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState<string | null>(null);

  const amountNum = Number(amount);
  const amountOk = Number.isSafeInteger(amountNum) && amountNum > 0;
  const tooMuch = user !== null && amountOk && amountNum > user.budget;
  const messageOver = message.length > OFFER_MESSAGE_MAX;
  const pending = data.pending_offer;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!amountOk || !ownerId || messageOver) return;
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      const offer = await createOffer({
        player_id: data.player_id,
        amount: amountNum,
        to_manager_id: Number(ownerId),
        ...(message.trim() ? { message: message.trim() } : {}),
      });
      setSent(t('offers.make.sent', { name: offer.to_manager?.display_name ?? '' }));
      setMessage('');
      notifyOffersChanged();
      onChanged();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      await withdrawOffer(pending.id);
      notifyOffersChanged();
      onChanged();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>{t('offers.make.heading')}</h2>
      {sent && <Alert kind="success">{sent}</Alert>}
      {pending ? (
        <>
          <p>
            {t('offers.make.pending', {
              amount: fmt.money(pending.amount),
              name: pending.to_manager?.display_name ?? '',
            })}
          </p>
          {error !== null && <ErrorMessage error={error} />}
          <p className="button-row">
            <button type="button" className="btn btn-small btn-ghost-dark" disabled={busy} onClick={withdraw}>
              {busy ? t('common.working') : t('offers.withdraw')}
            </button>
            <Link className="btn btn-small" to="/offers">
              {t('offers.make.viewAll')}
            </Link>
          </p>
        </>
      ) : (
        <form className="form" onSubmit={submit}>
          <p className="muted small">{t('offers.make.help')}</p>
          <div className="form-row">
            {data.owners.length > 1 && (
              <div className="field grow">
                <label htmlFor="offer-owner">{t('offers.make.owner')}</label>
                <select id="offer-owner" required value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                  <option value="">{t('offers.make.chooseOwner')}</option>
                  {data.owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.display_name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {data.owners.length === 1 && (
              <p className="grow">{t('offers.make.to', { name: data.owners[0]!.display_name })}</p>
            )}
            <div className="field">
              <label htmlFor="offer-amount">{t('offers.make.amount')}</label>
              <input
                id="offer-amount"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                required
                value={amount}
                aria-invalid={tooMuch}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
          </div>
          {amountOk && (
            <p className={tooMuch ? 'muted small counter over' : 'muted small'}>
              {fmt.money(amountNum)}
              {tooMuch && ` · ${t('offers.make.overBudget')}`}
            </p>
          )}
          <div className="field">
            <label htmlFor="offer-message">{t('offers.make.message')}</label>
            <textarea
              id="offer-message"
              rows={2}
              value={message}
              aria-describedby="offer-message-count"
              aria-invalid={messageOver}
              onChange={(e) => setMessage(e.target.value)}
            />
            <span id="offer-message-count" className={messageOver ? 'counter over' : 'counter'}>
              {t('common.charCount', { count: message.length, max: OFFER_MESSAGE_MAX })}
            </span>
          </div>
          {error !== null && <ErrorMessage error={error} />}
          <div>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || !amountOk || !ownerId || messageOver || tooMuch}
            >
              {busy ? t('common.working') : t('offers.make.submit')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
