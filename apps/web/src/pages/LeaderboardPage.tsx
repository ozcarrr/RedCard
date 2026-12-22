import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { getLeaderboard, getLeagues } from '../api/endpoints.ts';
import type { LeaderboardSort } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { Pagination } from '../components/Pagination.tsx';
import { Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useAsync } from '../lib/useAsync.ts';

const PAGE_SIZE = 20;
const MATCHDAYS = Array.from({ length: 38 }, (_, i) => i + 1);
const SORTS: readonly LeaderboardSort[] = ['points', 'exact', 'played'];

export function LeaderboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const leagues = useAsync((signal) => getLeagues(signal), []);

  const league = params.get('league') ?? '';
  const matchdayParam = Number.parseInt(params.get('matchday') ?? '', 10);
  const matchday = MATCHDAYS.includes(matchdayParam) ? matchdayParam : undefined;
  const sortParam = params.get('sort') as LeaderboardSort | null;
  const sort: LeaderboardSort = sortParam && SORTS.includes(sortParam) ? sortParam : 'points';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const board = useAsync(
    (signal) => getLeaderboard({ league: league || undefined, matchday, sort, page, page_size: PAGE_SIZE }, signal),
    [league, matchday, sort, page],
  );

  function update(changes: Record<string, string | number | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, String(v));
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next);
  }

  return (
    <>
      <h1>{t('leaderboard.title')}</h1>
      <p className="muted">
        {t('leaderboard.intro')}{' '}
        {user ? <Link to="/predictions">{t('leaderboard.toPredictions')}</Link> : null}
      </p>

      {leagues.status === 'error' && <ErrorMessage error={leagues.error} onRetry={leagues.reload} />}
      <div className="filters panel">
        <div className="field">
          <label htmlFor="leaderboard-scope">{t('leaderboard.scope')}</label>
          <select id="leaderboard-scope" value={league} onChange={(e) => update({ league: e.target.value })}>
            <option value="">{t('leaderboard.overall')}</option>
            {(leagues.data ?? []).map((l) => (
              <option key={l.slug} value={l.slug}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="leaderboard-matchday">{t('fixtures.matchday')}</label>
          <select
            id="leaderboard-matchday"
            value={matchday ?? ''}
            onChange={(e) => update({ matchday: e.target.value })}
          >
            <option value="">{t('leaderboard.allMatchdays')}</option>
            {MATCHDAYS.map((m) => (
              <option key={m} value={m}>
                {t('fixtures.matchdayN', { n: m })}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="leaderboard-sort">{t('leaderboard.sortBy')}</label>
          <select
            id="leaderboard-sort"
            value={sort}
            onChange={(e) => update({ sort: e.target.value === 'points' ? null : e.target.value })}
          >
            {SORTS.map((s) => (
              <option key={s} value={s}>
                {t(`leaderboard.sort.${s}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {board.status === 'error' && <ErrorMessage error={board.error} onRetry={board.reload} />}
      {board.status === 'loading' && !board.data && <Loading />}
      {board.data &&
        (board.data.items.length === 0 ? (
          <Empty>{t('leaderboard.empty')}</Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table className={board.status === 'loading' ? 'table is-stale' : 'table'}>
                <thead>
                  <tr>
                    <th className="num">{t('leaderboard.col.rank')}</th>
                    <th>{t('leaderboard.col.manager')}</th>
                    <th className="num">{t('leaderboard.col.points')}</th>
                    <th className="num">{t('leaderboard.col.exact')}</th>
                    <th className="num">{t('leaderboard.col.played')}</th>
                  </tr>
                </thead>
                <tbody>
                  {board.data.items.map((r) => (
                    <tr key={r.manager_id} className={r.manager_id === user?.id ? 'leaderboard-me' : undefined}>
                      <td className="num">{r.rank}</td>
                      <td>
                        <strong>{r.display_name}</strong> <span className="muted">@{r.username}</span>
                        {r.manager_id === user?.id && <span className="chip chip-public">{t('leaderboard.you')}</span>}
                      </td>
                      <td className="num">
                        <strong>{r.points}</strong>
                      </td>
                      <td className="num">{r.exact}</td>
                      <td className="num">{r.played}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={board.data.page}
              pageSize={board.data.page_size}
              total={board.data.total}
              onPage={(p) => update({ page: p })}
            />
          </>
        ))}
    </>
  );
}
