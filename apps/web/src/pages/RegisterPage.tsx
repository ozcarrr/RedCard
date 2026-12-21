import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext.tsx';
import { ErrorMessage } from '../components/Status.tsx';
import { currentLang } from '../lib/format.ts';

export function RegisterPage() {
  const { t, i18n } = useTranslation();
  const { register, user } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (user && !busy) return <Navigate to="/squad" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await register({ username, email, password, locale: currentLang(i18n.resolvedLanguage) });
      void navigate('/squad', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="auth-card panel">
      <h1>{t('auth.registerTitle')}</h1>
      <p className="muted">{t('auth.registerIntro')}</p>
      <form onSubmit={onSubmit} className="form">
        <label htmlFor="reg-username">{t('auth.username')}</label>
        <input
          id="reg-username"
          autoComplete="username"
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <label htmlFor="reg-email">{t('auth.email')}</label>
        <input
          id="reg-email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <label htmlFor="reg-password">{t('auth.password')}</label>
        <input
          id="reg-password"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <p className="muted small">{t('auth.fakeDataHint')}</p>
        {error !== null && <ErrorMessage error={error} />}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? t('common.working') : t('auth.registerButton')}
        </button>
      </form>
      <p className="muted">
        {t('auth.haveAccount')} <Link to="/login">{t('auth.loginLink')}</Link>
      </p>
    </section>
  );
}
