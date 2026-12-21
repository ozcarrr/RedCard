import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { getPlayers } from '../api/endpoints.ts';
import { POSITIONS, type PlayerQuery } from '../api/types.ts';
import { PositionTag } from '../components/Football.tsx';
import { Pagination } from '../components/Pagination.tsx';
import { Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useClubs } from '../lib/clubs.ts';
import { useFormat } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';

const SORTS = ['overall', 'market_value', 'name'] as const;
type Sort = (typeof SORTS)[number];

function readQuery(params: URLSearchParams): Required<Pick<PlayerQuery, 'sort' | 'order' | 'page'>> & PlayerQuery {
  const sortRaw = params.get('sort');
  const sort: Sort = (SORTS as readonly string[]).includes(sortRaw ?? '') ? (sortRaw as Sort) : 'overall';
  const orderRaw = params.get('order');
  const order = orderRaw === 'asc' || orderRaw === 'desc' ? orderRaw : sort === 'name' ? 'asc' : 'desc';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  return {
    q: params.get('q') ?? '',
    position: params.get('position') ?? '',
    club_id: params.get('club_id') ?? '',
    sort,
    order,
    page,
  };
}

export function PlayersPage() {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [params, setParams] = useSearchParams();
  const query = readQuery(params);
  const { clubs, byId } = useClubs();
  const [qInput, setQInput] = useState(query.q ?? '');

  // Keep the search box in sync with back/forward navigation.
  useEffect(() => setQInput(query.q ?? ''), [query.q]);

  const key = params.toString();
  const result = useAsync((signal) => getPlayers(query, signal), [key]);

  function update(changes: Partial<Record<keyof PlayerQuery, string | number>>, resetPage = true) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === '' || v === undefined) next.delete(k);
      else next.set(k, String(v));
    }
    if (resetPage && !('page' in changes)) next.delete('page');
    setParams(next);
  }

  function onSearch(e: FormEvent) {
    e.preventDefault();
    update({ q: qInput.trim() });
  }

  const data = result.data;
  const sortedClubs = [...clubs].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <h1>{t('players.title')}</h1>
      <form className="filters" onSubmit={onSearch} role="search">
        <div className="field grow">
          <label htmlFor="players-q">{t('players.search')}</label>
          <div className="input-group">
            <input
              id="players-q"
              type="search"
              value={qInput}
              placeholder={t('players.searchPlaceholder')}
              onChange={(e) => setQInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              {t('players.searchButton')}
            </button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="players-position">{t('players.position')}</label>
          <select id="players-position" value={query.position} onChange={(e) => update({ position: e.target.value })}>
            <option value="">{t('players.allPositions')}</option>
            {POSITIONS.map((p) => (
              <option key={p} value={p}>
                {t(`positions.${p}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="players-club">{t('players.club')}</label>
          <select id="players-club" value={String(query.club_id ?? '')} onChange={(e) => update({ club_id: e.target.value })}>
            <option value="">{t('players.allClubs')}</option>
            {sortedClubs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="players-sort">{t('players.sortBy')}</label>
          <select id="players-sort" value={query.sort} onChange={(e) => update({ sort: e.target.value })}>
            {SORTS.map((s) => (
              <option key={s} value={s}>
                {t(`players.sort.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="players-order">{t('players.order')}</label>
          <select id="players-order" value={query.order} onChange={(e) => update({ order: e.target.value })}>
            <option value="desc">{t('players.desc')}</option>
            <option value="asc">{t('players.asc')}</option>
          </select>
        </div>
      </form>

      {result.status === 'error' && <ErrorMessage error={result.error} onRetry={result.reload} />}
      {result.status === 'loading' && !data && <Loading />}
      {data && (
        <div className={result.status === 'loading' ? 'is-refreshing' : undefined}>
          <p className="muted small" aria-live="polite">
            {t('players.count', { count: data.total })}
          </p>
          {data.items.length === 0 ? (
            <Empty>{t('players.none')}</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{t('players.col.name')}</th>
                    <th scope="col">{t('players.col.position')}</th>
                    <th scope="col">{t('players.col.club')}</th>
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
                  {data.items.map((p) => {
                    const club = p.club_id !== null ? byId.get(p.club_id) : undefined;
                    return (
                      <tr key={p.id}>
                        <td>
                          <Link to={`/players/${p.id}`}>{p.display_name}</Link>
                        </td>
                        <td>
                          <PositionTag position={p.position} />
                        </td>
                        <td>
                          {p.club_id !== null ? (
                            <Link to={`/clubs/${p.club_id}`}>{p.club_short_name ?? club?.short_name ?? p.club_name ?? `#${p.club_id}`}</Link>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>{fmt.country(p.nationality)}</td>
                        <td className="num">
                          <strong>{p.overall}</strong>
                        </td>
                        <td className="num">{fmt.money(p.market_value)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={data.page}
            pageSize={data.page_size}
            total={data.total}
            onPage={(page) => update({ page: page > 1 ? page : '' }, false)}
          />
        </div>
      )}
    </>
  );
}
