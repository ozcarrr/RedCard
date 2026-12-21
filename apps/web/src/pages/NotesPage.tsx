import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { createNote, deleteNote, getNotes, updateNote } from '../api/endpoints.ts';
import type { ScoutingNote } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { NoteForm } from '../components/NoteForm.tsx';
import { Empty, ErrorMessage, Loading } from '../components/Status.tsx';
import { useFormat } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';

type Filter = 'all' | 'mine' | 'public';

export function NotesPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const preselect = Number.parseInt(params.get('player') ?? '', 10);
  const notes = useAsync((signal) => getNotes(signal), []);
  const [filter, setFilter] = useState<Filter>('all');
  const [showForm, setShowForm] = useState(Number.isFinite(preselect));

  const list = (notes.data ?? []).filter((n) =>
    filter === 'mine' ? isMine(n, user?.id) : filter === 'public' ? n.visibility === 'public' : true,
  );

  return (
    <>
      <div className="page-head">
        <h1>{t('notes.title')}</h1>
        <button type="button" className="btn btn-primary" aria-expanded={showForm} onClick={() => setShowForm((s) => !s)}>
          {showForm ? t('common.close') : t('notes.new')}
        </button>
      </div>
      <p className="muted">{t('notes.intro')}</p>

      {showForm && (
        <section className="panel">
          <h2>{t('notes.new')}</h2>
          <NoteForm
            allowPlayerChange
            initialPlayerId={Number.isFinite(preselect) ? preselect : null}
            submitLabel={t('notes.create')}
            onSubmit={async (input) => {
              await createNote(input);
              setShowForm(false);
              notes.reload();
            }}
          />
        </section>
      )}

      <div className="tabs" role="group" aria-label={t('notes.filter')}>
        {(['all', 'mine', 'public'] as const).map((f) => (
          <button
            key={f}
            type="button"
            className={filter === f ? 'tab active' : 'tab'}
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
          >
            {t(`notes.filters.${f}`)}
          </button>
        ))}
      </div>

      {notes.status === 'error' && <ErrorMessage error={notes.error} onRetry={notes.reload} />}
      {notes.status === 'loading' && !notes.data && <Loading />}
      {notes.data &&
        (list.length === 0 ? (
          <Empty>{t('notes.none')}</Empty>
        ) : (
          <div className="card-list">
            {list.map((n) => (
              <NoteCard key={n.id} note={n} mine={isMine(n, user?.id)} onChanged={notes.reload} />
            ))}
          </div>
        ))}
    </>
  );
}

export function isMine(note: ScoutingNote, userId: number | undefined): boolean {
  return note.is_own ?? (userId !== undefined && note.manager_id === userId);
}

export function NoteCard({
  note,
  mine,
  onChanged,
  linkToDetail = true,
}: {
  note: ScoutingNote;
  mine: boolean;
  onChanged: () => void;
  linkToDetail?: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onChanged();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <article className="panel note-card">
        <NoteForm
          allowPlayerChange={false}
          initial={{
            player: { id: note.player_id, name: note.player_name ?? t('notes.playerFallback', { id: note.player_id }) },
            title: note.title,
            body: note.body,
            visibility: note.visibility,
          }}
          submitLabel={t('common.save')}
          onCancel={() => setEditing(false)}
          onSubmit={async (input) => {
            await updateNote(note.id, { title: input.title, body: input.body, visibility: input.visibility });
            setEditing(false);
            onChanged();
          }}
        />
      </article>
    );
  }

  return (
    <article className="panel note-card">
      <header className="note-head">
        <h2>{linkToDetail ? <Link to={`/notes/${note.id}`}>{note.title}</Link> : note.title}</h2>
        <span className={`chip chip-${note.visibility}`}>{t(`notes.${note.visibility}`)}</span>
      </header>
      <p className="muted small">
        <Link to={`/players/${note.player_id}`}>
          {note.player_name ?? t('notes.playerFallback', { id: note.player_id })}
        </Link>
        {' · '}
        {mine ? t('notes.byYou') : t('notes.by', { name: note.author_name ?? `#${note.manager_id}` })}
        {note.created_at && ` · ${fmt.date(note.created_at)}`}
      </p>
      {/* User-generated text: plain text only. */}
      <p className="note-body">{note.body}</p>
      {mine && (
        <div className="button-row">
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => setEditing(true)}>
            {t('common.edit')}
          </button>
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() =>
              run(() => updateNote(note.id, { visibility: note.visibility === 'public' ? 'private' : 'public' }))
            }
          >
            {note.visibility === 'public' ? t('notes.makePrivate') : t('notes.makePublic')}
          </button>
          {confirmDelete ? (
            <>
              <button
                type="button"
                className="btn btn-small btn-danger"
                disabled={busy}
                onClick={() => run(() => deleteNote(note.id))}
              >
                {t('notes.confirmDelete')}
              </button>
              <button type="button" className="btn btn-small" onClick={() => setConfirmDelete(false)}>
                {t('common.cancel')}
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-small btn-ghost-dark" onClick={() => setConfirmDelete(true)}>
              {t('common.delete')}
            </button>
          )}
        </div>
      )}
      {error !== null && <ErrorMessage error={error} />}
    </article>
  );
}
