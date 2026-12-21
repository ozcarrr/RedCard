import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { getClubs, getLeagues } from '../api/endpoints.ts';
import type { Club, League } from '../api/types.ts';
import { ClubBadge } from '../components/Football.tsx';
import { Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useAsync } from '../lib/useAsync.ts';

export function ClubsPage() {
  const { t } = useTranslation();
  const data = useAsync(
    async (signal) => {
      const [leagues, clubs] = await Promise.all([getLeagues(signal), getClubs(undefined, signal)]);
      return { leagues, clubs };
    },
    [],
  );

  if (data.status === 'error' && !data.data) return <ErrorMessage error={data.error} onRetry={data.reload} />;
  if (!data.data) return <Loading />;

  const { leagues, clubs } = data.data;
  const groups: { league: League | null; clubs: Club[] }[] = leagues.map((league) => ({
    league,
    clubs: clubs.filter((c) => c.league_id === league.id),
  }));
  const orphans = clubs.filter((c) => !leagues.some((l) => l.id === c.league_id));
  if (orphans.length) groups.push({ league: null, clubs: orphans });

  return (
    <>
      <h1>{t('clubs.title')}</h1>
      <p className="muted">{t('clubs.disclaimer')}</p>
      {clubs.length === 0 && <Empty>{t('clubs.none')}</Empty>}
      {groups
        .filter((g) => g.clubs.length > 0)
        .map((g) => (
          <section key={g.league?.id ?? 'other'} className="league-group">
            <h2>
              {g.league ? g.league.name : t('clubs.otherLeague')}
              {g.league && <span className="muted small"> · {g.league.country} · {g.league.season}</span>}
            </h2>
            <ul className="club-grid">
              {[...g.clubs]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((c) => (
                  <li key={c.id}>
                    <Link
                      to={`/clubs/${c.id}`}
                      className="club-card"
                      style={{ borderTopColor: c.color_primary ?? undefined }}
                    >
                      <ClubBadge clubId={c.id} name={c.name} size={48} />
                      <span>
                        <strong>{c.name}</strong>
                        <span className="muted small">{c.city}</span>
                      </span>
                    </Link>
                  </li>
                ))}
            </ul>
          </section>
        ))}
    </>
  );
}
