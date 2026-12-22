import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { isApiError } from '../api/client.ts';
import {
  deletePrediction,
  getFixturePredictions,
  getFixtures,
  getLeagues,
  getMyPredictions,
  getSeason,
  savePrediction,
} from '../api/endpoints.ts';
import type { Fixture, FixtureClub, MyPrediction } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { ClubBadge } from '../components/Football.tsx';
import { ScoreCorrection } from '../components/ScoreCorrection.tsx';
import { Alert, Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { describeError } from '../lib/errors.ts';
import { useFormat } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';

const PAGE_SIZE = 100; // the API maximum
const MATCHDAYS = Array.from({ length: 38 }, (_, i) => i + 1);
const MAX_GOALS = 20;

/**
 * Season time, ticking. The server's season clock maps the install date onto the seed
 * season (GET /api/season); the browser extrapolates from there between refreshes.
 */
function useSeasonNow(): number | null {
  const season = useAsync(async (signal) => ({ clock: await getSeason(signal), fetchedAt: Date.now() }), []);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  if (!season.data) return null;
  const base = Date.parse(season.data.clock.season_now);
  return Number.isNaN(base) ? null : base + (now - season.data.fetchedAt);
}

function isLocked(f: Fixture, seasonNow: number | null): boolean {
  if (f.status !== 'scheduled') return true;
  const kickoff = f.kickoff ? Date.parse(f.kickoff) : Number.NaN;
  return seasonNow !== null && !Number.isNaN(kickoff) && kickoff <= seasonNow;
}

export function PredictionsPage() {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [params, setParams] = useSearchParams();
  const seasonNow = useSeasonNow();
  const leagues = useAsync((signal) => getLeagues(signal), []);
  const league = params.get('league') || leagues.data?.[0]?.slug || '';

  // Default matchday: the one with the next fixture still to be played.
  const next = useAsync(
    async (signal) => (league ? getFixtures({ league, status: 'scheduled', page_size: 1 }, signal) : null),
    [league],
  );
  const requested = Number.parseInt(params.get('matchday') ?? '', 10);
  const matchday = MATCHDAYS.includes(requested)
    ? requested
    : next.data
      ? (next.data.items[0]?.matchday ?? MATCHDAYS.at(-1)!)
      : null;

  const fixtures = useAsync(
    async (signal) =>
      league && matchday !== null ? getFixtures({ league, matchday, page_size: PAGE_SIZE }, signal) : null,
    [league, matchday],
  );
  const mine = useAsync(
    async (signal) => (league && matchday !== null ? getMyPredictions({ league, matchday }, signal) : null),
    [league, matchday],
  );

  function update(changes: Record<string, string | number | null>) {
    const nextParams = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === '') nextParams.delete(k);
      else nextParams.set(k, String(v));
    }
    setParams(nextParams);
  }

  const byFixture = new Map((mine.data ?? []).map((p) => [p.fixture.id, p]));
  const matchdayPoints = (mine.data ?? []).reduce((sum, p) => sum + (p.points ?? 0), 0);
  const reload = () => {
    mine.reload();
    fixtures.reload();
  };

  return (
    <>
      <h1>{t('predictions.title')}</h1>
      <p className="muted">{t('predictions.intro')}</p>
      <p className="muted">
        {t('predictions.rules')} <Link to="/leaderboard">{t('predictions.toLeaderboard')}</Link>
      </p>
      {seasonNow !== null && (
        <p className="muted">{t('predictions.seasonNow', { date: fmt.dateTime(new Date(seasonNow).toISOString()) })}</p>
      )}

      {leagues.status === 'error' && <ErrorMessage error={leagues.error} onRetry={leagues.reload} />}
      <div className="filters panel">
        <div className="field">
          <label htmlFor="predictions-league">{t('fixtures.league')}</label>
          <select
            id="predictions-league"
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
          <label htmlFor="predictions-matchday">{t('fixtures.matchday')}</label>
          <select
            id="predictions-matchday"
            value={matchday ?? ''}
            disabled={matchday === null}
            onChange={(e) => update({ matchday: e.target.value })}
          >
            {MATCHDAYS.map((m) => (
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
            disabled={matchday === null || matchday <= 1}
            onClick={() => matchday !== null && update({ matchday: matchday - 1 })}
          >
            ← {t('pagination.prev')}
          </button>
          <button
            type="button"
            className="btn btn-small"
            disabled={matchday === null || matchday >= MATCHDAYS.length}
            onClick={() => matchday !== null && update({ matchday: matchday + 1 })}
          >
            {t('pagination.next')} →
          </button>
        </div>
      </div>

      {next.status === 'error' && <ErrorMessage error={next.error} onRetry={next.reload} />}
      {fixtures.status === 'error' && <ErrorMessage error={fixtures.error} onRetry={fixtures.reload} />}
      {mine.status === 'error' && <ErrorMessage error={mine.error} onRetry={mine.reload} />}
      {(fixtures.status === 'loading' || mine.status === 'loading') && !fixtures.data && <Loading />}

      {fixtures.data &&
        (fixtures.data.items.length === 0 ? (
          <Empty>{t('fixtures.none')}</Empty>
        ) : (
          <>
            <h2>{t('fixtures.matchdayN', { n: fixtures.data.items[0]!.matchday })}</h2>
            {mine.data && mine.data.some((p) => p.points !== null) && (
              <p>
                <strong>{t('predictions.matchdayPoints', { count: matchdayPoints })}</strong>
              </p>
            )}
            <ul
              className={fixtures.status === 'loading' ? 'fixture-list is-stale' : 'fixture-list'}
              aria-busy={fixtures.status === 'loading'}
            >
              {fixtures.data.items.map((f) => (
                <PredictionRow
                  key={f.id}
                  fixture={f}
                  prediction={byFixture.get(f.id) ?? null}
                  locked={isLocked(f, seasonNow) || byFixture.get(f.id)?.fixture.locked === true}
                  seasonNow={seasonNow}
                  onChanged={reload}
                />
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

function PredictionRow({
  fixture: f,
  prediction,
  locked,
  seasonNow,
  onChanged,
}: {
  fixture: Fixture;
  prediction: MyPrediction | null;
  locked: boolean;
  seasonNow: number | null;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const finished = f.status === 'finished' && f.home_goals !== null && f.away_goals !== null;

  return (
    <li className="prediction-item">
      <div className="fixture">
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
      </div>
      {locked ? (
        <LockedPrediction fixture={f} prediction={prediction} />
      ) : (
        <PredictionForm fixture={f} prediction={prediction} seasonNow={seasonNow} onChanged={onChanged} />
      )}
      {finished && <ScoreCorrection fixtureId={f.id} onApplied={onChanged} />}
    </li>
  );
}

function PredictionForm({
  fixture: f,
  prediction,
  seasonNow,
  onChanged,
}: {
  fixture: Fixture;
  prediction: MyPrediction | null;
  seasonNow: number | null;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [home, setHome] = useState(prediction ? String(prediction.home_goals) : '');
  const [away, setAway] = useState(prediction ? String(prediction.away_goals) : '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    setHome(prediction ? String(prediction.home_goals) : '');
    setAway(prediction ? String(prediction.away_goals) : '');
  }, [prediction?.home_goals, prediction?.away_goals]);

  const parse = (v: string) => (/^\d{1,2}$/.test(v.trim()) ? Number(v.trim()) : Number.NaN);

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ kind: 'success', text: success });
      onChanged();
    } catch (err) {
      const text = isApiError(err, 'PREDICTION_LOCKED') ? t('predictions.lockedError') : describeError(err, t);
      setMessage({ kind: 'error', text });
      if (isApiError(err, 'PREDICTION_LOCKED')) onChanged();
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const h = parse(home);
    const a = parse(away);
    if (Number.isNaN(h) || Number.isNaN(a) || h > MAX_GOALS || a > MAX_GOALS) {
      setMessage({ kind: 'error', text: t('predictions.invalid', { max: MAX_GOALS }) });
      return;
    }
    const submittedAt = seasonNow === null ? undefined : new Date(seasonNow).toISOString();
    void run(() => savePrediction(f.id, h, a, submittedAt), t('predictions.saved'));
  }

  const homeName = f.home_club.short_name || f.home_club.name;
  const awayName = f.away_club.short_name || f.away_club.name;
  return (
    <form className="prediction-form" onSubmit={onSubmit}>
      <label className="visually-hidden" htmlFor={`pred-${f.id}-home`}>
        {t('predictions.goalsFor', { club: homeName })}
      </label>
      <input
        id={`pred-${f.id}-home`}
        className="prediction-goals"
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_GOALS}
        step={1}
        required
        value={home}
        onChange={(e) => setHome(e.target.value)}
      />
      <span aria-hidden="true">–</span>
      <label className="visually-hidden" htmlFor={`pred-${f.id}-away`}>
        {t('predictions.goalsFor', { club: awayName })}
      </label>
      <input
        id={`pred-${f.id}-away`}
        className="prediction-goals"
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_GOALS}
        step={1}
        required
        value={away}
        onChange={(e) => setAway(e.target.value)}
      />
      <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
        {prediction ? t('predictions.update') : t('predictions.save')}
      </button>
      {prediction && (
        <button
          type="button"
          className="btn btn-ghost-dark btn-small"
          disabled={busy}
          onClick={() => void run(() => deletePrediction(f.id), t('predictions.removed'))}
        >
          {t('predictions.remove')}
        </button>
      )}
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
    </form>
  );
}

function LockedPrediction({ fixture: f, prediction }: { fixture: Fixture; prediction: MyPrediction | null }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const others = useAsync(
    async (signal) => (open ? getFixturePredictions(f.id, signal) : null),
    [open, f.id],
  );

  return (
    <div className="prediction-locked">
      <span className="chip">{t('predictions.locked')}</span>{' '}
      {prediction ? (
        <span>
          {t('predictions.yours', { home: prediction.home_goals, away: prediction.away_goals })}{' '}
          {prediction.points !== null ? (
            <span className={prediction.points > 0 ? 'chip chip-public' : 'chip'}>
              {t('predictions.points', { count: prediction.points })}
            </span>
          ) : (
            <span className="muted">{t('predictions.pending')}</span>
          )}
        </span>
      ) : (
        <span className="muted">{t('predictions.noPrediction')}</span>
      )}{' '}
      <button type="button" className="btn btn-ghost-dark btn-small" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? t('predictions.hideOthers') : t('predictions.showOthers')}
      </button>
      {open && others.status === 'error' && <ErrorMessage error={others.error} onRetry={others.reload} />}
      {open && others.status === 'loading' && <Loading />}
      {open &&
        others.data &&
        (others.data.length === 0 ? (
          <p className="muted">{t('predictions.nobody')}</p>
        ) : (
          <ul className="prediction-others">
            {others.data.map((p) => (
              <li key={p.id}>
                <span className={p.manager?.id === user?.id ? 'prediction-me' : undefined}>
                  {p.manager?.display_name ?? '—'}
                </span>{' '}
                <strong>
                  {p.home_goals} – {p.away_goals}
                </strong>
                {p.points !== null && <span className="muted"> · {t('predictions.points', { count: p.points })}</span>}
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
