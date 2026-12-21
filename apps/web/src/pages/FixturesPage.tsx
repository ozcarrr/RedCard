import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { getFixtures, getLeagues } from '../api/endpoints.ts';
import type { Fixture, FixtureClub } from '../api/types.ts';
import { ClubBadge } from '../components/Football.tsx';
import { Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useFormat } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';

const PAGE_SIZE = 100; // the API maximum

interface LeagueMatchdays {
  matchdays: number[];
  /** Latest matchday whose fixtures are all finished (else the latest with any result). */
  latestFinished: number | null;
}

/** Matchday list per league: fetched once (a season is a few hundred rows) and cached. */
const matchdayCache = new Map<string, Promise<LeagueMatchdays>>();

async function fetchLeagueMatchdays(league: string): Promise<LeagueMatchdays> {
  const first = await getFixtures({ league, page: 1, page_size: PAGE_SIZE });
  const pages = Math.ceil(first.total / PAGE_SIZE);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, i) => getFixtures({ league, page: i + 2, page_size: PAGE_SIZE })),
  );
  const all = [first, ...rest].flatMap((p) => p.items);
  const byMatchday = new Map<number, { total: number; finished: number }>();
  for (const f of all) {
    const m = byMatchday.get(f.matchday) ?? { total: 0, finished: 0 };
    m.total += 1;
    if (f.status === 'finished') m.finished += 1;
    byMatchday.set(f.matchday, m);
  }
  const matchdays = [...byMatchday.keys()].sort((a, b) => a - b);
  const complete = matchdays.filter((m) => byMatchday.get(m)!.finished === byMatchday.get(m)!.total);
  const started = matchdays.filter((m) => byMatchday.get(m)!.finished > 0);
  return { matchdays, latestFinished: complete.at(-1) ?? started.at(-1) ?? null };
}

function loadLeagueMatchdays(league: string): Promise<LeagueMatchdays> {
  let p = matchdayCache.get(league);
  if (!p) {
    p = fetchLeagueMatchdays(league).catch((err: unknown) => {
      matchdayCache.delete(league);
      throw err;
    });
    matchdayCache.set(league, p);
  }
  return p;
}

export function FixturesPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const leagues = useAsync((signal) => getLeagues(signal), []);
  const league = params.get('league') || leagues.data?.[0]?.slug || '';
  const meta = useAsync(async () => (league ? loadLeagueMatchdays(league) : null), [league]);
  const requested = Number.parseInt(params.get('matchday') ?? '', 10);
  const matchdays = meta.data?.matchdays ?? [];
  const matchday = matchdays.includes(requested)
    ? requested
    : (meta.data?.latestFinished ?? matchdays[0] ?? null);
  const fixtures = useAsync(
    async (signal) =>
      league && matchday !== null ? getFixtures({ league, matchday, page_size: PAGE_SIZE }, signal) : null,
    [league, matchday],
  );

  function update(changes: Record<string, string | number | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, String(v));
    }
    setParams(next);
  }

  const idx = matchday === null ? -1 : matchdays.indexOf(matchday);

  return (
    <>
      <h1>{t('fixtures.title')}</h1>
      <p className="muted">{t('fixtures.intro')}</p>

      {leagues.status === 'error' && <ErrorMessage error={leagues.error} onRetry={leagues.reload} />}
      <div className="filters panel">
        <div className="field">
          <label htmlFor="fixtures-league">{t('fixtures.league')}</label>
          <select
            id="fixtures-league"
            value={league}
            onChange={(e) => update({ league: e.target.value, matchday: null })}
          >
            {(leagues.data ?? []).map((l) => (
              <option key={l.slug} value={l.slug}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="fixtures-matchday">{t('fixtures.matchday')}</label>
          <select
            id="fixtures-matchday"
            value={matchday ?? ''}
            disabled={matchdays.length === 0}
            onChange={(e) => update({ matchday: e.target.value })}
          >
            {matchdays.map((m) => (
              <option key={m} value={m}>
                {t('fixtures.matchdayN', { n: m })}
              </option>
            ))}
          </select>
        </div>
        <div className="field button-row matchday-nav">
          <button
            type="button"
            className="btn btn-small"
            disabled={idx <= 0}
            onClick={() => update({ matchday: matchdays[idx - 1] ?? null })}
          >
            ← {t('pagination.prev')}
          </button>
          <button
            type="button"
            className="btn btn-small"
            disabled={idx === -1 || idx >= matchdays.length - 1}
            onClick={() => update({ matchday: matchdays[idx + 1] ?? null })}
          >
            {t('pagination.next')} →
          </button>
        </div>
      </div>

      {meta.status === 'error' && <ErrorMessage error={meta.error} onRetry={meta.reload} />}
      {fixtures.status === 'error' && <ErrorMessage error={fixtures.error} onRetry={fixtures.reload} />}
      {(leagues.status === 'loading' || meta.status === 'loading' || (fixtures.status === 'loading' && !fixtures.data)) && (
        <Loading />
      )}
      {meta.data && matchdays.length === 0 && <Empty>{t('fixtures.none')}</Empty>}
      {fixtures.data &&
        (fixtures.data.items.length === 0 ? (
          <Empty>{t('fixtures.none')}</Empty>
        ) : (
          <>
            {/* Heading from the loaded data, so it never labels the previous matchday's rows. */}
            <h2>{t('fixtures.matchdayN', { n: fixtures.data.items[0]!.matchday })}</h2>
            <ul className={fixtures.status === 'loading' ? 'fixture-list is-stale' : 'fixture-list'} aria-busy={fixtures.status === 'loading'}>
              {fixtures.data.items.map((f) => (
                <FixtureRow key={f.id} fixture={f} />
              ))}
            </ul>
          </>
        ))}
    </>
  );
}

function Team({ club, side }: { club: FixtureClub; side: 'home' | 'away' }) {
  return (
    <Link to={`/clubs/${club.id}`} className={`fixture-team fixture-${side}`} title={club.name}>
      {side === 'away' && <ClubBadge clubId={club.id} name={club.name} size={24} />}
      <span>{club.short_name || club.name}</span>
      {side === 'home' && <ClubBadge clubId={club.id} name={club.name} size={24} />}
    </Link>
  );
}

function FixtureRow({ fixture: f }: { fixture: Fixture }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const finished = f.status === 'finished' && f.home_goals !== null && f.away_goals !== null;
  return (
    <li className="fixture">
      <Team club={f.home_club} side="home" />
      <div className="fixture-score">
        {finished ? (
          <>
            <strong aria-label={`${f.home_goals} – ${f.away_goals}`}>
              {f.home_goals} – {f.away_goals}
            </strong>
            <small>{t('fixtures.finished')}</small>
          </>
        ) : (
          <>
            <strong>{t('fixtures.vs')}</strong>
            <small>{fmt.dateTime(f.kickoff) || t('fixtures.scheduled')}</small>
          </>
        )}
      </div>
      <Team club={f.away_club} side="away" />
    </li>
  );
}
