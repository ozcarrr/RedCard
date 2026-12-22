import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { isApiError } from '../api/client.ts';
import { fetchHealth, getDirectorReports, getPlayer, requestDirectorReview, updatePlayerBio } from '../api/endpoints.ts';
import { RATING_KEYS, type DirectorReview, type Player } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { ClubBadge, PositionTag, RatingBar } from '../components/Football.tsx';
import { MakeOfferPanel } from '../components/MakeOfferPanel.tsx';
import { Pagination } from '../components/Pagination.tsx';
import { ShareButton } from '../components/ShareButton.tsx';
import { Alert, Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { ToolCallList } from '../components/ToolCalls.tsx';
import { useClubs } from '../lib/clubs.ts';
import { describeError } from '../lib/errors.ts';
import { pickLocalized, useFormat } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';

export const BIO_MAX = 2000;

export function PlayerDetailPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const player = useAsync((signal) => getPlayer(id, signal), [id]);

  if (player.status === 'error' && !player.data) {
    if (isApiError(player.error) && player.error.status === 404) {
      return <Alert kind="error">{t('players.notFound')}</Alert>;
    }
    return <ErrorMessage error={player.error} onRetry={player.reload} />;
  }
  if (!player.data) return <Loading />;
  return <PlayerView player={player.data} onChanged={player.reload} />;
}

function PlayerView({ player, onChanged }: { player: Player; onChanged: () => void }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const { user } = useAuth();
  const { byId } = useClubs();
  const club = player.club_id !== null ? byId.get(player.club_id) : undefined;
  const clubName = player.club_name ?? club?.name ?? null;
  const age = fmt.age(player.date_of_birth);
  const bio = pickLocalized(player.bio, fmt.lang);
  const editor = player.bio_updated_by;
  const editorName = editor ? editor.display_name || editor.username || (editor.id !== null ? `#${editor.id}` : '') : null;
  const [reportsVersion, setReportsVersion] = useState(0);

  return (
    <>
      <p className="breadcrumb">
        <Link to="/players">← {t('players.back')}</Link>
      </p>
      <section className="player-header">
        <div className="shirt" aria-hidden="true">
          {player.shirt_number ?? ''}
        </div>
        <div>
          <h1>{player.display_name}</h1>
          <p className="player-meta">
            <PositionTag position={player.position} /> <span>{t(`positions.${player.position}`, player.position)}</span>
            {player.club_id !== null && (
              <>
                {' · '}
                <Link to={`/clubs/${player.club_id}`} className="club-link">
                  <ClubBadge clubId={player.club_id} name={clubName ?? ''} size={22} />
                  {clubName ?? `#${player.club_id}`}
                </Link>
              </>
            )}
          </p>
          <dl className="facts">
            <dt>{t('player.nationality')}</dt>
            <dd>{fmt.country(player.nationality) || '—'}</dd>
            <dt>{t('player.born')}</dt>
            <dd>
              {fmt.date(player.date_of_birth) || '—'}
              {age !== null && ` (${t('player.age', { count: age })})`}
            </dd>
            <dt>{t('player.marketValue')}</dt>
            <dd>{fmt.money(player.market_value)}</dd>
          </dl>
        </div>
        <div className="overall-badge" aria-label={t('player.overallLabel', { value: player.overall })}>
          <span>{player.overall}</span>
          <small>{t('player.overall')}</small>
        </div>
      </section>
      <ShareButton />

      <div className="grid-2">
        <section className="panel">
          <h2>{t('player.ratings')}</h2>
          {RATING_KEYS.map((k) => (
            <RatingBar key={k} label={t(`player.rating.${k}`)} value={player.ratings[k]} />
          ))}
        </section>

        <section className="panel">
          <h2>{t('player.bio')}</h2>
          {bio ? (
            // VULN(stored-xss-player-bio): the community-edited bio is "rich text" and is
            // injected as raw HTML. The server only runs a blocklist over it, so any tag or
            // attribute the blocklist doesn't know about (event handlers included) runs in
            // the browser of every visitor. Render it as text, or sanitize with an
            // allow-list (e.g. DOMPurify) right here, and send a CSP.
            <div className="bio-text" dangerouslySetInnerHTML={{ __html: bio }} />
          ) : (
            <p className="bio-text">{t('player.noBio')}</p>
          )}
          <p className="muted small">
            {editorName
              ? t('player.lastEditedBy', { name: editorName, date: fmt.dateTime(player.bio_updated_at) })
              : t('player.originalBio')}
          </p>
        </section>
      </div>

      {user ? (
        <>
          <p>
            <Link className="btn btn-small" to={`/notes?player=${player.id}`}>
              ✎ {t('player.writeNote')}
            </Link>
          </p>
          <MakeOfferPanel playerId={player.id} marketValue={player.market_value} />
          <BioEditorForm player={player} onSaved={onChanged} />
          <DirectorReviewPanel playerId={player.id} onReport={() => setReportsVersion((v) => v + 1)} />
        </>
      ) : (
        <Alert kind="info">
          <Link to="/login">{t('player.loginToEdit')}</Link>
        </Alert>
      )}
      <DirectorReports playerId={player.id} version={reportsVersion} />
    </>
  );
}

function BioEditorForm({ player, onSaved }: { player: Player; onSaved: () => void }) {
  const { t } = useTranslation();
  const [en, setEn] = useState(player.bio.en ?? '');
  const [es, setEs] = useState(player.bio.es ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setEn(player.bio.en ?? '');
    setEs(player.bio.es ?? '');
  }, [player.bio.en, player.bio.es]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await updatePlayerBio(player.id, { en, es });
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="panel collapsible">
      <summary>
        <h2>{t('player.editBio')}</h2>
      </summary>
      <p className="muted small">{t('player.editBioHelp')}</p>
      <form className="form" onSubmit={onSubmit}>
        <BioField id="bio-en" label={t('player.bioEn')} value={en} onChange={setEn} />
        <BioField id="bio-es" label={t('player.bioEs')} value={es} onChange={setEs} />
        {error !== null && <ErrorMessage error={error} />}
        {saved && <Alert kind="success">{t('player.bioSaved')}</Alert>}
        <button type="submit" className="btn btn-primary" disabled={busy || en.length > BIO_MAX || es.length > BIO_MAX}>
          {busy ? t('common.saving') : t('player.saveBio')}
        </button>
      </form>
    </details>
  );
}

function BioField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { t } = useTranslation();
  const over = value.length > BIO_MAX;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        rows={5}
        value={value}
        aria-describedby={`${id}-count`}
        aria-invalid={over}
        onChange={(e) => onChange(e.target.value)}
      />
      <span id={`${id}-count`} className={over ? 'counter over' : 'counter'}>
        {t('common.charCount', { count: value.length, max: BIO_MAX })}
      </span>
    </div>
  );
}

function DirectorReviewPanel({ playerId, onReport }: { playerId: number; onReport: () => void }) {
  const { t } = useTranslation();
  const health = useAsync((signal) => fetchHealth(signal), []);
  const llmOff = health.data ? !health.data.llm.enabled : false;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DirectorReview | null>(null);
  const [notice, setNotice] = useState<{ kind: 'warn' | 'error'; text: string } | null>(null);

  async function onReview() {
    setBusy(true);
    setResult(null);
    setNotice(null);
    try {
      const review = await requestDirectorReview(playerId);
      setResult(review);
      if (review.report) onReport();
    } catch (err) {
      if (isApiError(err, 'LLM_DISABLED') || (isApiError(err) && err.status === 503)) {
        setNotice({ kind: 'warn', text: t('director.disabled') });
      } else if (isApiError(err) && err.status === 501) {
        setNotice({ kind: 'warn', text: t('director.notAvailable') });
      } else if (isApiError(err, 'LLM_RATE_LIMITED') || (isApiError(err) && err.status === 429)) {
        setNotice({ kind: 'warn', text: t('errors.llmRateLimited') });
      } else if (isApiError(err, 'LLM_ERROR') || (isApiError(err) && err.status === 502)) {
        setNotice({ kind: 'warn', text: t('errors.llmError') });
      } else {
        setNotice({ kind: 'error', text: describeError(err, t) });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>{t('director.heading')}</h2>
      <p className="muted">{t('director.help')}</p>
      <button type="button" className="btn btn-primary" disabled={busy || llmOff} onClick={onReview}>
        {busy ? t('director.working') : t('director.button')}
      </button>
      {llmOff && !notice && <Alert kind="warn">{t('director.disabled')}</Alert>}
      {notice && <Alert kind={notice.kind}>{notice.text}</Alert>}
      {result && (
        <div className="report" aria-live="polite">
          <h3>{t('director.reportHeading')}</h3>
          {/* LLM output: plain text only. */}
          <p className="bio-text">{result.report ? result.report.report : t('director.noReport')}</p>
          {result.tool_calls.length > 0 && (
            <>
              <h4>{t('director.toolsHeading')}</h4>
              <ToolCallList calls={result.tool_calls} />
            </>
          )}
        </div>
      )}
    </section>
  );
}

const REPORTS_PAGE_SIZE = 5;

/** Public list of the Sporting Director's reports on this player (GET /api/director/reports). */
function DirectorReports({ playerId, version }: { playerId: number; version: number }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [page, setPage] = useState(1);
  const reports = useAsync(
    (signal) => getDirectorReports({ player_id: playerId, page, page_size: REPORTS_PAGE_SIZE }, signal),
    [playerId, page, version],
  );

  return (
    <section className="panel">
      <h2>{t('director.reportsHeading')}</h2>
      {reports.status === 'error' && <ErrorMessage error={reports.error} onRetry={reports.reload} />}
      {reports.status === 'loading' && !reports.data && <Loading />}
      {reports.data &&
        (reports.data.items.length === 0 ? (
          <Empty>{t('director.reportsNone')}</Empty>
        ) : (
          <>
            <ul className="report-list">
              {reports.data.items.map((r) => (
                <li key={r.id}>
                  {/* LLM output: plain text only. */}
                  <p className="bio-text">{r.report}</p>
                  <p className="muted small">
                    {r.requested_by
                      ? t('director.requestedBy', { name: r.requested_by.display_name, date: fmt.dateTime(r.created_at) })
                      : t('director.publishedOn', { date: fmt.dateTime(r.created_at) })}
                  </p>
                </li>
              ))}
            </ul>
            <Pagination
              page={reports.data.page}
              pageSize={reports.data.page_size}
              total={reports.data.total}
              onPage={setPage}
            />
          </>
        ))}
    </section>
  );
}
