import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { isApiError } from '../api/client.ts';
import { getNote } from '../api/endpoints.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { Alert, ErrorMessage, Loading } from '../components/Status.tsx';
import { useAsync } from '../lib/useAsync.ts';
import { NoteCard, isMine } from './NotesPage.tsx';

export function NoteDetailPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const note = useAsync((signal) => getNote(id, signal), [id]);

  let content;
  if (note.status === 'error' && !note.data) {
    content =
      isApiError(note.error) && (note.error.status === 404 || note.error.status === 403) ? (
        <Alert kind="error">{t('notes.notFound')}</Alert>
      ) : (
        <ErrorMessage error={note.error} onRetry={note.reload} />
      );
  } else if (!note.data) {
    content = <Loading />;
  } else {
    content = (
      <NoteCard
        note={note.data}
        mine={isMine(note.data, user?.id)}
        linkToDetail={false}
        onChanged={() => {
          getNote(id)
            .then(note.setData)
            .catch(() => void navigate('/notes'));
        }}
      />
    );
  }

  return (
    <>
      <p className="breadcrumb">
        <Link to="/notes">← {t('notes.back')}</Link>
      </p>
      {content}
    </>
  );
}
