import { useTranslation } from 'react-i18next';
import { request } from '../api/client.ts';
import { Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useFormat } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';

/** GET /api/admin/overview */
interface AdminOverview {
  counts: { managers: number; players: number; open_listings: number };
  total_budget: number;
  recent_registrations: Array<{ id: number; username: string; display_name: string; created_at: string }>;
  challenges: { solved: number; total: number };
}

function getAdminOverview(signal?: AbortSignal): Promise<AdminOverview> {
  return request<AdminOverview>('/api/admin/overview', { signal });
}

/**
 * Club operations dashboard. The nav only links here for admins (Layout.tsx);
 * the server is in charge of deciding who may actually read the data.
 */
export function AdminPage() {
  const { t } = useTranslation();
  const fmt = useFormat();
  const overview = useAsync((signal) => getAdminOverview(signal), []);

  return (
    <>
      <h1>{t('admin.title')}</h1>
      <p className="muted">{t('admin.intro')}</p>

      {overview.status === 'loading' && !overview.data && <Loading />}
      {overview.status === 'error' && <ErrorMessage error={overview.error} onRetry={overview.reload} />}

      {overview.data && (
        <>
          <div className="stat-row">
            <div className="stat">
              <span>{t('admin.managers')}</span>
              <strong>{fmt.number(overview.data.counts.managers)}</strong>
            </div>
            <div className="stat">
              <span>{t('admin.players')}</span>
              <strong>{fmt.number(overview.data.counts.players)}</strong>
            </div>
            <div className="stat">
              <span>{t('admin.openListings')}</span>
              <strong>{fmt.number(overview.data.counts.open_listings)}</strong>
            </div>
            <div className="stat">
              <span>{t('admin.totalBudget')}</span>
              <strong>{fmt.moneyCompact(overview.data.total_budget)}</strong>
            </div>
            <div className="stat">
              <span>{t('admin.challengesSolved')}</span>
              <strong>
                {t('admin.challengesOf', {
                  solved: overview.data.challenges.solved,
                  total: overview.data.challenges.total,
                })}
              </strong>
            </div>
          </div>

          <h2>{t('admin.recentRegistrations')}</h2>
          {overview.data.recent_registrations.length === 0 ? (
            <Empty>{t('admin.noRegistrations')}</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th className="num">{t('admin.id')}</th>
                    <th>{t('admin.username')}</th>
                    <th>{t('admin.displayName')}</th>
                    <th>{t('admin.registered')}</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.data.recent_registrations.map((r) => (
                    <tr key={r.id}>
                      <td className="num">{r.id}</td>
                      <td>{r.username}</td>
                      <td>{r.display_name}</td>
                      <td>{fmt.dateTime(r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
