import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { isApiError } from '../api/client.ts';
import { createShareLink, shareLinkUrl } from '../api/endpoints.ts';
import type { ShareLink } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { describeError } from '../lib/errors.ts';

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * "Share" for the current page: asks the API for a short link (`/s/<code>`) to
 * `location.pathname + search` and shows it with a copy button. Only for
 * logged-in managers (creating a link needs an account); renders nothing otherwise.
 */
export function ShareButton() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  const target = location.pathname + location.search;
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<ShareLink | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [copy, setCopy] = useState<CopyState>('idle');

  // A link belongs to one page: start over when the page changes.
  useEffect(() => {
    setLink(null);
    setError(null);
    setCopy('idle');
  }, [target]);

  if (!user) return null;

  async function onShare() {
    setBusy(true);
    setError(null);
    setCopy('idle');
    try {
      setLink(await createShareLink(target));
    } catch (err) {
      setLink(null);
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function onCopy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopy('copied');
    } catch {
      // No clipboard access (insecure context, permissions): select it for a manual copy.
      inputRef.current?.select();
      setCopy('failed');
    }
  }

  function errorText(err: unknown): string {
    if (isApiError(err, 'INVALID_SHARE_PATH')) return t('share.errorInvalid');
    if (isApiError(err, 'SHARE_RATE_LIMITED')) return t('share.errorRateLimited');
    return describeError(err, t);
  }

  const url = link ? shareLinkUrl(link.code) : null;

  return (
    <div className="share-box">
      <button type="button" className="btn btn-small" onClick={onShare} disabled={busy} aria-busy={busy}>
        <span aria-hidden="true">🔗</span> {busy ? t('share.creating') : t('share.button')}
      </button>
      {url && (
        <div className="share-result" role="status">
          <label htmlFor={inputId} className="small">
            {link?.reused ? t('share.existing') : t('share.ready')}
          </label>
          <div className="input-group">
            <input
              id={inputId}
              ref={inputRef}
              type="text"
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button type="button" className="btn btn-small" onClick={() => onCopy(url)}>
              {copy === 'copied' ? t('share.copied') : t('share.copy')}
            </button>
          </div>
          {copy === 'failed' && <p className="muted small">{t('share.copyFailed')}</p>}
        </div>
      )}
      {error !== null && (
        <p className="share-error small" role="alert">
          {errorText(error)}
        </p>
      )}
    </div>
  );
}
