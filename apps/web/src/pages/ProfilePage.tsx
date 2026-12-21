import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { updateMe } from '../api/endpoints.ts';
import type { Lang, Manager } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { Alert, ErrorMessage, Loading } from '../components/Status.tsx';
import { setLanguage } from '../i18n/index.ts';
import { useClubs } from '../lib/clubs.ts';
import { useFormat } from '../lib/format.ts';

export function ProfilePage() {
  const { user } = useAuth();
  if (!user) return <Loading />;
  return <ProfileForm key={user.id} user={user} />;
}

function ProfileForm({ user }: { user: Manager }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const { setUser } = useAuth();
  const { clubs } = useClubs();
  const [displayName, setDisplayName] = useState(user.display_name ?? '');
  const [bio, setBio] = useState(user.bio ?? '');
  const [locale, setLocale] = useState<Lang>(user.locale === 'es' ? 'es' : 'en');
  const [favourite, setFavourite] = useState(user.favourite_club_id !== null ? String(user.favourite_club_id) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await updateMe({
        display_name: displayName.trim() || null,
        bio: bio || null,
        locale,
        favourite_club_id: favourite ? Number(favourite) : null,
      });
      // Some APIs answer PATCH with 204; keep what we sent in that case.
      setUser(
        updated.id
          ? updated
          : {
              ...user,
              display_name: displayName.trim() || null,
              bio: bio || null,
              locale,
              favourite_club_id: favourite ? Number(favourite) : null,
            },
      );
      setLanguage(locale);
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const sortedClubs = [...clubs].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <h1>{t('profile.title')}</h1>
      <section className="panel">
        <dl className="facts">
          <dt>{t('auth.username')}</dt>
          <dd>{user.username}</dd>
          {user.email && (
            <>
              <dt>{t('auth.email')}</dt>
              <dd>{user.email}</dd>
            </>
          )}
          <dt>{t('profile.role')}</dt>
          <dd>{t(`profile.roles.${user.role}`)}</dd>
          <dt>{t('squad.budget')}</dt>
          <dd>{fmt.money(user.budget)}</dd>
          {user.created_at && (
            <>
              <dt>{t('profile.memberSince')}</dt>
              <dd>{fmt.date(user.created_at)}</dd>
            </>
          )}
        </dl>
      </section>

      <form className="panel form" onSubmit={onSubmit}>
        <h2>{t('profile.edit')}</h2>
        <div className="field">
          <label htmlFor="profile-display-name">{t('profile.displayName')}</label>
          <input
            id="profile-display-name"
            maxLength={80}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="profile-bio">{t('profile.bio')}</label>
          <textarea id="profile-bio" rows={4} value={bio} onChange={(e) => setBio(e.target.value)} />
        </div>
        <div className="form-row">
          <div className="field">
            <label htmlFor="profile-locale">{t('profile.locale')}</label>
            <select id="profile-locale" value={locale} onChange={(e) => setLocale(e.target.value === 'es' ? 'es' : 'en')}>
              <option value="en">{t('language.en')}</option>
              <option value="es">{t('language.es')}</option>
            </select>
          </div>
          <div className="field grow">
            <label htmlFor="profile-club">{t('profile.favouriteClub')}</label>
            <select id="profile-club" value={favourite} onChange={(e) => setFavourite(e.target.value)}>
              <option value="">{t('profile.noClub')}</option>
              {sortedClubs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        {error !== null && <ErrorMessage error={error} />}
        {saved && <Alert kind="success">{t('profile.saved')}</Alert>}
        <div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </form>
    </>
  );
}
