import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { buyListing, createListing, getMySquad, getTransfers, withdrawListing } from '../api/endpoints.ts';
import type { PlayerSummary, TransferListing } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { PositionTag } from '../components/Football.tsx';
import { Alert, Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useFormat } from '../lib/format.ts';
import { SQUAD_MAX } from '../lib/squads.ts';
import { useAsync } from '../lib/useAsync.ts';

export function TransfersPage() {
  const { t } = useTranslation();
  const { user, refresh, setUser } = useAuth();
  const fmt = useFormat();
  const listings = useAsync((signal) => getTransfers(signal), []);
  const userId = user?.id ?? null;
  const squad = useAsync(async (signal) => (userId === null ? null : getMySquad(signal)), [userId]);
  const [message, setMessage] = useState<string | null>(null);

  const squadPlayers = squad.data?.players ?? [];
  const squadIds = new Set(squadPlayers.map((p) => p.id));
  const squadFull = squadPlayers.length >= SQUAD_MAX;
  const myListedIds = (listings.data ?? []).filter((l) => userId !== null && l.seller_manager_id === userId).map((l) => l.player_id);

  /** After buy/list/withdraw: reload the market and the squad, and refresh the budget chip. */
  function afterChange(msg: string, budget?: number | null) {
    setMessage(msg);
    listings.reload();
    squad.reload();
    if (user && typeof budget === 'number') setUser({ ...user, budget });
    void refresh();
  }

  return (
    <>
      <h1>{t('transfers.title')}</h1>
      <p className="muted">{t('transfers.intro')}</p>
      {user && (
        <p>
          {t('transfers.yourBudget')} <strong>{fmt.money(user.budget)}</strong>
          {squad.data && (
            <>
              {' · '}
              {t('transfers.squadStatus', { count: squadPlayers.length, max: SQUAD_MAX })}{' '}
              <Link to="/squad">{t('transfers.manageSquad')}</Link>
            </>
          )}
        </p>
      )}
      {message && <Alert kind="success">{message}</Alert>}

      <h2>{t('transfers.openListings')}</h2>
      {listings.status === 'error' && <ErrorMessage error={listings.error} onRetry={listings.reload} />}
      {listings.status === 'loading' && !listings.data && <Loading />}
      {listings.data &&
        (listings.data.length === 0 ? (
          <Empty>{t('transfers.none')}</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t('players.col.name')}</th>
                  <th scope="col">{t('players.col.position')}</th>
                  <th scope="col" className="num">
                    {t('players.col.overall')}
                  </th>
                  <th scope="col">{t('transfers.seller')}</th>
                  <th scope="col" className="num">
                    {t('transfers.price')}
                  </th>
                  <th scope="col">
                    <span className="visually-hidden">{t('transfers.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {listings.data.map((l) => (
                  <ListingRow
                    key={l.id}
                    listing={l}
                    inSquad={squadIds.has(l.player_id)}
                    squadFull={squad.data ? squadFull : false}
                    onChanged={afterChange}
                  />
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {user ? (
        <SellForm
          players={squadPlayers}
          loading={squad.status === 'loading' && !squad.data}
          error={squad.status === 'error' ? squad.error : null}
          onRetry={squad.reload}
          listedIds={myListedIds}
          onListed={() => afterChange(t('transfers.listed'))}
        />
      ) : (
        <Alert kind="info">
          <Link to="/login">{t('transfers.loginToTrade')}</Link>
        </Alert>
      )}
    </>
  );
}

function ListingRow({
  listing,
  inSquad,
  squadFull,
  onChanged,
}: {
  listing: TransferListing;
  inSquad: boolean;
  squadFull: boolean;
  onChanged: (msg: string, budget?: number | null) => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const { user } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const name = listing.player?.display_name ?? t('notes.playerFallback', { id: listing.player_id });
  const mine = user !== null && listing.seller_manager_id === user.id;
  const affordable = user !== null && user.budget >= listing.asking_price;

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

  const buy = () =>
    run(async () => {
      const res = await buyListing(listing.id);
      onChanged(t('transfers.bought', { name, price: fmt.money(listing.asking_price) }), res.budget);
    });

  const withdraw = () =>
    run(async () => {
      await withdrawListing(listing.id);
      onChanged(t('transfers.withdrawn', { name }));
    });

  let actions = null;
  if (user) {
    if (confirming) {
      actions = (
        <span className="button-row">
          <button
            type="button"
            className={mine ? 'btn btn-small btn-danger' : 'btn btn-small btn-primary'}
            disabled={busy}
            onClick={mine ? withdraw : buy}
          >
            {busy
              ? t('common.working')
              : mine
                ? t('transfers.confirmWithdraw')
                : t('transfers.confirmBuy', { price: fmt.moneyCompact(listing.asking_price) })}
          </button>
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => setConfirming(false)}>
            {t('common.cancel')}
          </button>
        </span>
      );
    } else if (mine) {
      actions = (
        <button
          type="button"
          className="btn btn-small btn-ghost-dark"
          aria-label={t('transfers.withdrawLabel', { name })}
          onClick={() => setConfirming(true)}
        >
          {t('transfers.withdraw')}
        </button>
      );
    } else if (inSquad) {
      actions = <span className="muted small">{t('transfers.inSquad')}</span>;
    } else {
      const blocked = !affordable ? t('transfers.tooExpensive') : squadFull ? t('transfers.squadFull') : undefined;
      actions = (
        <button
          type="button"
          className="btn btn-small"
          disabled={blocked !== undefined}
          title={blocked}
          aria-label={t('transfers.buyLabel', { name })}
          onClick={() => setConfirming(true)}
        >
          {t('transfers.buy')}
        </button>
      );
    }
  }

  return (
    <tr>
      <td>
        <Link to={`/players/${listing.player_id}`}>{name}</Link>
        {error !== null && <ErrorMessage error={error} />}
      </td>
      <td>{listing.player ? <PositionTag position={listing.player.position} /> : '—'}</td>
      <td className="num">{listing.player?.overall ?? '—'}</td>
      <td>
        {listing.seller_manager_id === null
          ? t('transfers.freeAgentMarket')
          : mine
            ? t('transfers.you')
            : (listing.seller_name ?? `#${listing.seller_manager_id}`)}
      </td>
      <td className="num">
        <strong>{fmt.money(listing.asking_price)}</strong>
      </td>
      <td className="actions">{actions}</td>
    </tr>
  );
}

function SellForm({
  players,
  loading,
  error: loadError,
  onRetry,
  listedIds,
  onListed,
}: {
  players: PlayerSummary[];
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  listedIds: number[];
  onListed: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [playerId, setPlayerId] = useState('');
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const available = players.filter((p) => !listedIds.includes(p.id));
  const selected = available.find((p) => String(p.id) === playerId);
  const priceNum = Number(price);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selected || !Number.isFinite(priceNum) || priceNum <= 0) return;
    setBusy(true);
    setError(null);
    try {
      await createListing(selected.id, Math.round(priceNum));
      setPlayerId('');
      setPrice('');
      onListed();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>{t('transfers.sellHeading')}</h2>
      {loadError !== null && <ErrorMessage error={loadError} onRetry={onRetry} />}
      {loading && <Loading />}
      {!loading &&
        loadError === null &&
        (available.length === 0 ? (
          <Empty>{t('transfers.nothingToSell')}</Empty>
        ) : (
          <form className="form" onSubmit={onSubmit}>
            <div className="form-row">
              <div className="field grow">
                <label htmlFor="sell-player">{t('transfers.player')}</label>
                <select
                  id="sell-player"
                  required
                  value={playerId}
                  onChange={(e) => {
                    setPlayerId(e.target.value);
                    const p = available.find((x) => String(x.id) === e.target.value);
                    if (p && !price) setPrice(String(p.market_value));
                  }}
                >
                  <option value="">{t('transfers.choosePlayer')}</option>
                  {available.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.display_name} ({p.position}, {p.overall}) — {fmt.moneyCompact(p.market_value)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="sell-price">{t('transfers.askingPrice')}</label>
                <input
                  id="sell-price"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </div>
            </div>
            {priceNum > 0 && <p className="muted small">{fmt.money(priceNum)}</p>}
            {error !== null && <ErrorMessage error={error} />}
            <div>
              <button type="submit" className="btn btn-primary" disabled={busy || !selected || !(priceNum > 0)}>
                {busy ? t('common.working') : t('transfers.list')}
              </button>
            </div>
          </form>
        ))}
    </section>
  );
}
