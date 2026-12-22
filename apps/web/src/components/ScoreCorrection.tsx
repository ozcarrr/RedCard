import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../api/client.ts';
import { confirmCorrection, getOpenCorrection, proposeCorrection, withdrawCorrection } from '../api/corrections.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { describeError } from '../lib/errors.ts';
import { useAsync } from '../lib/useAsync.ts';
import { Alert, ErrorMessage, Loading } from './Status.tsx';

const MAX_GOALS = 20;
const CONFIRMATIONS_NEEDED = 3;

/** "Wrong score?" on a finished fixture: propose a corrected score, or confirm the open one. */
export function ScoreCorrection({ fixtureId, onApplied }: { fixtureId: number; onApplied: () => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [home, setHome] = useState('');
  const [away, setAway] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const current = useAsync(
    async (signal) => ({ correction: open ? await getOpenCorrection(fixtureId, signal) : null }),
    [open, fixtureId],
  );

  function errorText(err: unknown): string {
    if (isApiError(err, 'SCORE_UNCHANGED')) return t('corrections.errors.SCORE_UNCHANGED');
    if (isApiError(err, 'CORRECTION_ALREADY_OPEN')) return t('corrections.errors.CORRECTION_ALREADY_OPEN');
    if (isApiError(err, 'CORRECTION_NOT_OPEN')) return t('corrections.errors.CORRECTION_NOT_OPEN');
    return describeError(err, t);
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
      current.reload();
    }
  }

  function onPropose(e: FormEvent) {
    e.preventDefault();
    const h = Number(home);
    const a = Number(away);
    if (![h, a].every((n) => Number.isInteger(n) && n >= 0 && n <= MAX_GOALS)) {
      setMessage({ kind: 'error', text: t('corrections.invalid', { max: MAX_GOALS }) });
      return;
    }
    void run(async () => {
      await proposeCorrection(fixtureId, h, a);
    });
  }

  const correction = current.data?.correction ?? null;
  return (
    <div className="prediction-locked">
      <button
        type="button"
        className="btn btn-ghost-dark btn-small"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          setMessage(null);
        }}
      >
        {open ? t('corrections.close') : t('corrections.open')}
      </button>
      {open && (
        <>
          <p className="muted">{t('corrections.intro', { count: CONFIRMATIONS_NEEDED })}</p>
          {current.status === 'error' && <ErrorMessage error={current.error} onRetry={current.reload} />}
          {current.status === 'loading' && !current.data && <Loading />}
          {correction ? (
            <p>
              {t('corrections.proposed', {
                name: correction.proposed_by.display_name,
                home: correction.home_goals,
                away: correction.away_goals,
              })}{' '}
              <span className="chip">
                {t('corrections.progress', {
                  count: correction.confirmations,
                  needed: correction.confirmations_needed,
                })}
              </span>{' '}
              {correction.confirmed_by_me ? (
                <span className="muted">{t('corrections.confirmed')}</span>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const { applied } = await confirmCorrection(correction.id);
                      if (!applied) return;
                      setMessage({ kind: 'success', text: t('corrections.applied') });
                      onApplied();
                    })
                  }
                >
                  {t('corrections.confirm')}
                </button>
              )}{' '}
              {correction.proposed_by.id === user?.id && (
                <button
                  type="button"
                  className="btn btn-ghost-dark btn-small"
                  disabled={busy}
                  onClick={() => void run(() => withdrawCorrection(correction.id))}
                >
                  {t('corrections.withdraw')}
                </button>
              )}
            </p>
          ) : (
            current.data && (
              <form className="prediction-form" onSubmit={onPropose}>
                <input
                  className="prediction-goals"
                  type="number"
                  min={0}
                  max={MAX_GOALS}
                  required
                  aria-label={t('corrections.homeGoals')}
                  value={home}
                  onChange={(e) => setHome(e.target.value)}
                />
                <span aria-hidden="true">–</span>
                <input
                  className="prediction-goals"
                  type="number"
                  min={0}
                  max={MAX_GOALS}
                  required
                  aria-label={t('corrections.awayGoals')}
                  value={away}
                  onChange={(e) => setAway(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
                  {t('corrections.propose')}
                </button>
              </form>
            )
          )}
          {message && <Alert kind={message.kind}>{message.text}</Alert>}
        </>
      )}
    </div>
  );
}
