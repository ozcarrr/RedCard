import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { isApiError } from '../api/client.ts';
import { getClub, getLeagues } from '../api/endpoints.ts';
import { POSITIONS } from '../api/types.ts';
import { ClubBadge, PositionTag } from '../components/Football.tsx';
import { ShareButton } from '../components/ShareButton.tsx';
import { Alert, Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useFormat } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';

export function ClubDetailPage() {
  const { t } = useTranslation();
  const fmt = useFormat();
  const { id = '' } = useParams();
  const club = useAsync((signal) => getClub(id, signal), [id]);
  const leagues = useAsync((signal) => getLeagues(signal), []);

  if (club.status === 'error' && !club.data) {
    if (isApiError(club.error) && club.error.status === 404) return <Alert kind="error">{t('clubs.notFound')}</Alert>;
    return <ErrorMessage error={club.error} onRetry={club.reload} />;
  }
  if (!club.data) return <Loading />;

  const c = club.data;
  const league = c.league ?? leagues.data?.find((l) => l.id === c.league_id) ?? null;
  const posOrder = (p: string) => {
    const i = (POSITIONS as readonly string[]).indexOf(p);
    return i === -1 ? 99 : i;
  };
  const players = [...c.players].sort(
    (a, b) => posOrder(a.position) - posOrder(b.position) || (a.shirt_number ?? 99) - (b.shirt_number ?? 99),
  );
  const squadValue = players.reduce((sum, p) => sum + p.market_value, 0);

  return (
    <>
      <p className="breadcrumb">
        <Link to="/clubs">← {t('clubs.back')}</Link>
      </p>
      <section
        className="club-header"
        style={{
          background: c.color_primary ?? undefined,
          color: c.color_secondary ?? undefined,
        }}
      >
        <ClubBadge clubId={c.id} name={c.name} size={96} />
        <div>
          <h1>{c.name}</h1>
          {league && <p>{league.name}</p>}
        </div>
      </section>
      <ShareButton />

      <section className="panel">
        <dl className="facts">
          <dt>{t('clubs.city')}</dt>
          <dd>{c.city ?? '—'}</dd>
          <dt>{t('clubs.stadium')}</dt>
          <dd>{c.stadium ?? '—'}</dd>
          <dt>{t('clubs.founded')}</dt>
          <dd>{c.founded ?? '—'}</dd>
          <dt>{t('clubs.squadValue')}</dt>
          <dd>{fmt.money(squadValue)}</dd>
        </dl>
      </section>

      <h2>{t('clubs.squad', { count: players.length })}</h2>
      {players.length === 0 ? (
        <Empty>{t('clubs.noPlayers')}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col" className="num">
                  {t('clubs.col.number')}
                </th>
                <th scope="col">{t('players.col.name')}</th>
                <th scope="col">{t('players.col.position')}</th>
                <th scope="col">{t('players.col.nationality')}</th>
                <th scope="col" className="num">
                  {t('players.col.overall')}
                </th>
                <th scope="col" className="num">
                  {t('players.col.value')}
                </th>
              </tr>
            </thead>
            <tbody>
              {players.map((p) => (
                <tr key={p.id}>
                  <td className="num">{p.shirt_number ?? ''}</td>
                  <td>
                    <Link to={`/players/${p.id}`}>{p.display_name}</Link>
                  </td>
                  <td>
                    <PositionTag position={p.position} />
                  </td>
                  <td>{fmt.country(p.nationality)}</td>
                  <td className="num">
                    <strong>{p.overall}</strong>
                  </td>
                  <td className="num">{fmt.money(p.market_value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
