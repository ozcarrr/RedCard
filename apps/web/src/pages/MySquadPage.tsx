import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { getMySquad, getTransfers, updateSquad } from '../api/endpoints.ts';
import type { PlayerSummary, Squad } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { PositionTag } from '../components/Football.tsx';
import { Alert, Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useFormat } from '../lib/format.ts';
import { FORMATIONS, SQUAD_MAX } from '../lib/squads.ts';
import { useAsync } from '../lib/useAsync.ts';

/**
 * My squad. The API only lets the owner rename the squad, change formation/privacy and
 * release players (PUT with a subset of the current player ids); new players are signed
 * on the transfer market.
 */
export function MySquadPage() {
  const { user } = useAuth();
  const squad = useAsync((signal) => getMySquad(signal), []);
  // Own open listings, to flag players that are currently on the market.
  const listings = useAsync((signal) => getTransfers(signal), []);
  const listedIds = new Set(
    (listings.data ?? []).filter((l) => user && l.seller_manager_id === user.id).map((l) => l.player_id),
  );

  if (squad.status === 'error' && !squad.data) return <ErrorMessage error={squad.error} onRetry={squad.reload} />;
  if (!squad.data) return <Loading />;
  return (
    <SquadView
      squad={squad.data}
      listedIds={listedIds}
      onUpdated={(s) => {
        squad.setData(s);
        listings.reload();
      }}
    />
  );
}

function SquadView({
  squad,
  listedIds,
  onUpdated,
}: {
  squad: Squad;
  listedIds: Set<number>;
  onUpdated: (squad: Squad) => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const { user } = useAuth();
  const players = squad.players ?? [];
  const [released, setReleased] = useState<string | null>(null);

  const value = players.reduce((s, p) => s + p.market_value, 0);
  const avg = players.length ? Math.round(players.reduce((s, p) => s + p.overall, 0) / players.length) : 0;
  const free = Math.max(0, SQUAD_MAX - players.length);

  return (
    <>
      <h1>{t('squad.title')}</h1>
      <div className="stat-row">
        <div className="stat">
          <span>{t('squad.players')}</span>
          <strong>
            {players.length}/{SQUAD_MAX}
          </strong>
        </div>
        <div className="stat">
          <span>{t('squad.avgOverall')}</span>
          <strong>{avg || '—'}</strong>
        </div>
        <div className="stat">
          <span>{t('squad.value')}</span>
          <strong>{fmt.moneyCompact(value)}</strong>
        </div>
        {user && (
          <div className="stat">
            <span>{t('squad.budget')}</span>
            <strong>{fmt.moneyCompact(user.budget)}</strong>
          </div>
        )}
      </div>

      <SettingsForm key={squad.id} squad={squad} onSaved={onUpdated} />

      <section className="panel">
        <div className="page-head">
          <h2>{t('squad.lineup')}</h2>
          {free > 0 && <span className="muted small">{t('squad.slotsLeft', { count: free })}</span>}
        </div>
        {released && <Alert kind="success">{released}</Alert>}
        {players.length === 0 ? (
          <Empty>{t('squad.empty')}</Empty>
        ) : (
          <ul className="squad-list">
            {players.map((p) => (
              <SquadRow
                key={p.id}
                squad={squad}
                player={p}
                listed={listedIds.has(p.id)}
                onReleased={(s) => {
                  setReleased(t('squad.released', { name: p.display_name }));
                  onUpdated(s);
                }}
              />
            ))}
          </ul>
        )}
        <div className="squad-market-link">
          {free > 0 ? (
            <Link className="btn btn-primary" to="/transfers">
              {t('squad.signPlayers')} →
            </Link>
          ) : (
            <Alert kind="info">{t('squad.full', { max: SQUAD_MAX })}</Alert>
          )}
        </div>
      </section>
    </>
  );
}

function SettingsForm({ squad, onSaved }: { squad: Squad; onSaved: (squad: Squad) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(squad.name);
  const [formation, setFormation] = useState(squad.formation);
  const [isPrivate, setIsPrivate] = useState(squad.is_private);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  const formations = (FORMATIONS as readonly string[]).includes(formation) ? FORMATIONS : [formation, ...FORMATIONS];

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      // No player_ids: settings never touch the line-up.
      onSaved(await updateSquad(squad.id, { name: name.trim(), formation, is_private: isPrivate }));
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel form" onSubmit={onSubmit}>
      <h2>{t('squad.settings')}</h2>
      <div className="form-row">
        <div className="field grow">
          <label htmlFor="squad-name">{t('squad.name')}</label>
          <input
            id="squad-name"
            required
            maxLength={64}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setSaved(false);
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="squad-formation">{t('squad.formation')}</label>
          <select
            id="squad-formation"
            value={formation}
            onChange={(e) => {
              setFormation(e.target.value);
              setSaved(false);
            }}
          >
            {formations.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </div>
      </div>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={isPrivate}
          onChange={(e) => {
            setIsPrivate(e.target.checked);
            setSaved(false);
          }}
        />
        {t('squad.private')}
      </label>
      <p className="muted small">{isPrivate ? t('squad.privateHelp') : t('squad.publicHelp')}</p>
      {error !== null && <ErrorMessage error={error} />}
      {saved && <Alert kind="success">{t('squad.saved')}</Alert>}
      <div>
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
          {busy ? t('common.saving') : t('squad.save')}
        </button>
      </div>
    </form>
  );
}

function SquadRow({
  squad,
  player,
  listed,
  onReleased,
}: {
  squad: Squad;
  player: PlayerSummary;
  listed: boolean;
  onReleased: (squad: Squad) => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function release() {
    setBusy(true);
    setError(null);
    try {
      const remaining = (squad.players ?? []).filter((p) => p.id !== player.id).map((p) => p.id);
      onReleased(await updateSquad(squad.id, { player_ids: remaining }));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <li className={confirming ? 'is-confirming' : undefined}>
      <div className="squad-row-main">
        <PositionTag position={player.position} />
        <Link to={`/players/${player.id}`} className="grow">
          {player.display_name}
        </Link>
        <span className="squad-row-meta">
          {listed && <span className="chip chip-public">{t('squad.listedChip')}</span>}
          <span className="muted small">{player.overall}</span>
          <span className="muted small">{fmt.moneyCompact(player.market_value)}</span>
          {!confirming && (
            <button
              type="button"
              className="btn btn-small btn-ghost-dark"
              aria-label={t('squad.releaseLabel', { name: player.display_name })}
              onClick={() => setConfirming(true)}
            >
              {t('squad.release')}
            </button>
          )}
        </span>
      </div>
      {confirming && (
        <div className="squad-row-confirm" role="group" aria-label={t('squad.releaseLabel', { name: player.display_name })}>
          <span className="small">{t('squad.confirmRelease', { name: player.display_name })}</span>
          <span className="button-row">
            <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={release}>
              {busy ? t('common.working') : t('squad.confirmReleaseButton')}
            </button>
            <button type="button" className="btn btn-small" disabled={busy} onClick={() => setConfirming(false)}>
              {t('common.cancel')}
            </button>
          </span>
        </div>
      )}
      {error !== null && <ErrorMessage error={error} />}
    </li>
  );
}
