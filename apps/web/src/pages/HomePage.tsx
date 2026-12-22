import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { fetchHealth } from '../api/endpoints.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { useChallenges } from '../challenges/ChallengesContext.tsx';
import { Alert, Loading } from '../components/Status.tsx';
import { describeError } from '../lib/errors.ts';
import { useAsync } from '../lib/useAsync.ts';

export function HomePage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { challenges } = useChallenges();
  const health = useAsync((signal) => fetchHealth(signal), []);
  const solved = challenges?.filter((c) => c.solved).length ?? 0;
  // GET /s/:code sends unknown or no-longer-valid share links here.
  const [params] = useSearchParams();
  const shareMissing = params.get('share') === 'missing';

  return (
    <>
      {shareMissing && <Alert kind="warn">{t('share.missing')}</Alert>}
      <section className="hero">
        <h1>{t('app.title')}</h1>
        <p>{t('app.tagline')}</p>
        <div className="hero-actions">
          {user ? (
            <Link className="btn btn-primary" to="/squad">
              {t('home.ctaSquad')}
            </Link>
          ) : (
            <Link className="btn btn-primary" to="/register">
              {t('home.ctaRegister')}
            </Link>
          )}
          <Link className="btn" to="/score-board">
            {t('home.ctaScoreBoard')}
          </Link>
        </div>
      </section>

      <div className="grid-2">
        <section className="panel">
          <h2>{t('home.introHeading')}</h2>
          <p>{t('home.intro1')}</p>
          <p>{t('home.intro2')}</p>
          {challenges && challenges.length > 0 && (
            <p>
              <strong>{t('home.progress', { solved, total: challenges.length })}</strong>
            </p>
          )}
        </section>

        <section className="panel panel-warning">
          <h2>{t('home.warningHeading')}</h2>
          <ul>
            <li>{t('home.warning1')}</li>
            <li>{t('home.warning2')}</li>
            <li>{t('home.warning3')}</li>
          </ul>
        </section>
      </div>

      <section className="panel" aria-live="polite">
        <h2>{t('health.heading')}</h2>
        {health.status === 'loading' && !health.data && <Loading label={t('health.loading')} />}
        {health.status === 'error' && (
          <p className="status-bad">{t('health.error', { message: describeError(health.error, t) })}</p>
        )}
        {health.data && (
          <>
            <dl className="status-list">
              <dt>{t('health.api')}</dt>
              <dd className="status-good">{t('health.ok')}</dd>
              <dt>{t('health.database')}</dt>
              <dd className={health.data.db === 'up' ? 'status-good' : 'status-bad'}>
                {health.data.db === 'up' ? t('health.up') : t('health.down')}
              </dd>
              <dt>{t('health.ai')}</dt>
              <dd className={health.data.llm.enabled ? 'status-good' : 'status-warn'}>
                {health.data.llm.enabled
                  ? t('health.aiEnabled', { provider: health.data.llm.provider })
                  : t('health.aiDisabled')}
              </dd>
            </dl>
            {!health.data.llm.enabled && <p className="notice">{t('health.aiDisabledMessage')}</p>}
          </>
        )}
      </section>
    </>
  );
}
