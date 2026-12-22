import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { getPublicSquads, getSquad } from '../api/endpoints.ts';
import type { PlayerSummary, Squad } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { PositionTag } from '../components/Football.tsx';
import { ShareButton } from '../components/ShareButton.tsx';
import { Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useFormat } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';

export function PublicSquadsPage() {
  const { t } = useTranslation();
  const squads = useAsync((signal) => getPublicSquads(signal), []);

  return (
    <>
      <h1>{t('publicSquads.title')}</h1>
      <p className="muted">{t('publicSquads.intro')}</p>
      <ShareButton />
      {squads.status === 'error' && <ErrorMessage error={squads.error} onRetry={squads.reload} />}
      {squads.status === 'loading' && !squads.data && <Loading />}
      {squads.data &&
        (squads.data.length === 0 ? (
          <Empty>{t('publicSquads.none')}</Empty>
        ) : (
          <div className="card-list">
            {squads.data.map((s) => (
              <SquadCard key={s.id} squad={s} />
            ))}
          </div>
        ))}
    </>
  );
}

function SquadCard({ squad }: { squad: Squad }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [players, setPlayers] = useState<PlayerSummary[] | null>(squad.players);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const count = squad.player_count;

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (!next || players) return;
    setLoading(true);
    setError(null);
    try {
      // The public list has no players; GET /api/squads/:id (login required) does.
      setPlayers((await getSquad(squad.id)).players ?? []);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  const canExpand = Boolean(squad.players) || Boolean(user);

  return (
    <article className="panel squad-card">
      <header>
        <h2>{squad.name}</h2>
        <p className="muted small">
          {squad.manager_name ? t('publicSquads.by', { name: squad.manager_name }) : null}
          {squad.manager_name ? ' · ' : null}
          {squad.formation}
          {` · ${t('publicSquads.players', { count })}`}
          {squad.total_value !== null && ` · ${fmt.moneyCompact(squad.total_value)}`}
        </p>
      </header>
      {canExpand ? (
        <button type="button" className="btn btn-small" aria-expanded={open} onClick={toggle}>
          {open ? t('publicSquads.hide') : t('publicSquads.show')}
        </button>
      ) : (
        <p className="muted small">
          <Link to="/login">{t('publicSquads.loginToView')}</Link>
        </p>
      )}
      {open && (
        <div className="squad-card-body">
          {loading && <Loading />}
          {error !== null && <ErrorMessage error={error} />}
          {players && (
            <ul className="squad-list compact">
              {players.map((p) => (
                <li key={p.id}>
                  <PositionTag position={p.position} />
                  <Link to={`/players/${p.id}`} className="grow">
                    {p.display_name}
                  </Link>
                  <span className="muted small">{p.overall}</span>
                  <span className="muted small">{fmt.moneyCompact(p.market_value)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}
