import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Challenge } from '../api/types.ts';
import { useChallenges } from '../challenges/ChallengesContext.tsx';
import { Stars } from '../components/Football.tsx';
import { Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useFormat } from '../lib/format.ts';

export function ScoreBoardPage() {
  const { t } = useTranslation();
  const { challenges, error, reload } = useChallenges();

  if (!challenges) {
    return (
      <>
        <h1>{t('scoreBoard.title')}</h1>
        {error ? <ErrorMessage error={error} onRetry={reload} /> : <Loading />}
      </>
    );
  }

  const solved = challenges.filter((c) => c.solved).length;
  const pct = challenges.length ? Math.round((solved / challenges.length) * 100) : 0;
  const levels = [...new Set(challenges.map((c) => c.difficulty))].sort((a, b) => a - b);
  const anyDisabled = challenges.some((c) => !c.enabled);

  return (
    <>
      <h1>{t('scoreBoard.title')}</h1>
      <p className="muted">{t('scoreBoard.intro')}</p>

      <div className="progress-wrap">
        <div
          className="progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={challenges.length}
          aria-valuenow={solved}
          aria-label={t('scoreBoard.progressLabel')}
        >
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <p>
          <strong>{t('scoreBoard.progress', { solved, total: challenges.length, pct })}</strong>
        </p>
      </div>

      {anyDisabled && <p className="notice">{t('scoreBoard.llmDisabled')}</p>}
      {error !== null && error !== undefined && <ErrorMessage error={error} onRetry={reload} />}
      {challenges.length === 0 && <Empty>{t('scoreBoard.none')}</Empty>}

      {levels.map((level) => {
        const group = challenges.filter((c) => c.difficulty === level);
        return (
          <section key={level} className="difficulty-group">
            <h2>
              <Stars count={level} /> {t(`scoreBoard.level.${level}`)}
              <span className="muted small">
                {' '}
                · {group.filter((c) => c.solved).length}/{group.length}
              </span>
            </h2>
            <ul className="challenge-list">
              {group.map((c) => (
                <ChallengeCard key={c.id} challenge={c} />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

function ChallengeCard({ challenge: c }: { challenge: Challenge }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [shown, setShown] = useState(0);
  const classes = ['challenge', c.solved ? 'solved' : '', c.enabled ? '' : 'disabled'].filter(Boolean).join(' ');

  return (
    <li className={classes} aria-disabled={!c.enabled || undefined}>
      <div className="challenge-head">
        <h3>{fmt.text(c.title)}</h3>
        <span className={c.solved ? 'chip chip-solved' : 'chip'}>
          {c.solved ? `✔ ${t('scoreBoard.solved')}` : t('scoreBoard.unsolved')}
        </span>
      </div>
      <p className="challenge-tags">
        <Stars count={c.difficulty} />
        <span className="chip chip-category">{t(`categories.${c.category}`, c.category)}</span>
        {c.owasp.map((o) => (
          <span key={o} className="chip chip-owasp">
            {o}
          </span>
        ))}
        {c.requires_llm && <span className="chip chip-llm">{t('scoreBoard.ai')}</span>}
      </p>
      <p>{fmt.text(c.description)}</p>
      {c.solved && c.solved_at && <p className="muted small">{t('scoreBoard.solvedAt', { date: fmt.dateTime(c.solved_at) })}</p>}
      {!c.enabled && <p className="status-warn small">{t('scoreBoard.configureLlm')}</p>}
      {c.hints.length > 0 && (
        <div className="hints">
          {c.hints.slice(0, shown).map((h, i) => (
            <p key={i} className="hint">
              <strong>{t('scoreBoard.hintN', { n: i + 1 })}</strong> {fmt.text(h)}
            </p>
          ))}
          {shown < c.hints.length && (
            <button type="button" className="btn btn-small" onClick={() => setShown((n) => n + 1)}>
              {t('scoreBoard.showHint', { n: shown + 1, total: c.hints.length })}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
