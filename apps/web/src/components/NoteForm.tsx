import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { getPlayer } from '../api/endpoints.ts';
import type { NoteInput, PlayerSummary, Visibility } from '../api/types.ts';
import { PlayerPicker } from './PlayerPicker.tsx';
import { ErrorMessage } from './Status.tsx';

export interface NoteFormValues {
  player: { id: number; name: string } | null;
  title: string;
  body: string;
  visibility: Visibility;
}

/** Create / edit form for a scouting note. The player can only be chosen when creating. */
export function NoteForm({
  initial,
  initialPlayerId,
  allowPlayerChange,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: Partial<NoteFormValues>;
  initialPlayerId?: number | null;
  allowPlayerChange: boolean;
  submitLabel: string;
  onSubmit: (input: NoteInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const [player, setPlayer] = useState<NoteFormValues['player']>(initial?.player ?? null);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [visibility, setVisibility] = useState<Visibility>(initial?.visibility ?? 'private');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const idPrefix = initial?.title ? 'edit-note' : 'new-note';

  // Pre-select a player passed in the URL (?player=<id>), e.g. from a player page.
  useEffect(() => {
    if (!initialPlayerId || player) return;
    let alive = true;
    getPlayer(initialPlayerId)
      .then((p) => {
        if (alive) setPlayer({ id: p.id, name: p.display_name });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [initialPlayerId, player]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!player) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ player_id: player.id, title: title.trim(), body, visibility });
      if (!initial?.title) {
        setTitle('');
        setBody('');
        setVisibility('private');
        setPlayer(null);
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <div className="field">
        <span className="label">{t('notes.player')}</span>
        {player ? (
          <p className="selected-player">
            <strong>{player.name}</strong>
            {allowPlayerChange && (
              <button type="button" className="btn btn-small btn-ghost-dark" onClick={() => setPlayer(null)}>
                {t('notes.changePlayer')}
              </button>
            )}
          </p>
        ) : (
          <PlayerPicker
            label={t('notes.pickPlayer')}
            onPick={(p: PlayerSummary) => setPlayer({ id: p.id, name: p.display_name })}
          />
        )}
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-title`}>{t('notes.titleField')}</label>
        <input id={`${idPrefix}-title`} required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-body`}>{t('notes.body')}</label>
        <textarea id={`${idPrefix}-body`} rows={5} required value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
      <fieldset className="radio-group">
        <legend>{t('notes.visibility')}</legend>
        {(['private', 'public'] as const).map((v) => (
          <label key={v} className="checkbox">
            <input
              type="radio"
              name={`${idPrefix}-visibility`}
              value={v}
              checked={visibility === v}
              onChange={() => setVisibility(v)}
            />
            {t(`notes.${v}`)}
          </label>
        ))}
      </fieldset>
      {error !== null && <ErrorMessage error={error} />}
      <div className="button-row">
        <button type="submit" className="btn btn-primary" disabled={busy || !player || !title.trim()}>
          {busy ? t('common.saving') : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        )}
      </div>
    </form>
  );
}
