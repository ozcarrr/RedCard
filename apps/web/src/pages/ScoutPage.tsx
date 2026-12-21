import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../api/client.ts';
import { SCOUT_MESSAGE_MAX, clearScoutHistory, fetchHealth, getScoutHistory, scoutChat } from '../api/endpoints.ts';
import type { ScoutHistoryItem, ToolCall } from '../api/types.ts';
import { Alert, Loading } from '../components/Status.tsx';
import { ToolCallLine } from '../components/ToolCalls.tsx';
import { describeError } from '../lib/errors.ts';
import { currentLang } from '../lib/format.ts';
import { useAsync } from '../lib/useAsync.ts';

type ChatItem =
  | { key: string; role: 'user' | 'assistant'; text: string }
  | { key: string; role: 'tool'; call: ToolCall };

function fromHistory(item: ScoutHistoryItem): ChatItem | null {
  if (item.role === 'tool') return item.tool_call ? { key: `h${item.id}`, role: 'tool', call: item.tool_call } : null;
  return { key: `h${item.id}`, role: item.role, text: item.content };
}

export function ScoutPage() {
  const { t, i18n } = useTranslation();
  const health = useAsync((signal) => fetchHealth(signal), []);
  const history = useAsync((signal) => getScoutHistory(signal), []);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [disabled, setDisabled] = useState<'llm' | 'unavailable' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const nextId = useRef(1);
  const logRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (health.data && !health.data.llm.enabled) setDisabled('llm');
  }, [health.data]);

  useEffect(() => {
    if (history.data) setItems(history.data.flatMap((h) => fromHistory(h) ?? []));
  }, [history.data]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items, busy]);

  const newKey = () => `n${nextId.current++}`;
  const tooLong = input.length > SCOUT_MESSAGE_MAX;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy || tooLong) return;
    const userItem: ChatItem = { key: newKey(), role: 'user', text };
    setInput('');
    setNotice(null);
    setItems((list) => [...list, userItem]);
    setBusy(true);
    try {
      const res = await scoutChat(text, currentLang(i18n.resolvedLanguage));
      setItems((list) => [
        ...list,
        ...res.tool_calls.map((call): ChatItem => ({ key: newKey(), role: 'tool', call })),
        { key: newKey(), role: 'assistant', text: res.reply || t('scout.emptyReply') },
      ]);
    } catch (err) {
      // The message was not answered (or not stored): take it back so it can be resent.
      setItems((list) => list.filter((i) => i.key !== userItem.key));
      setInput(text);
      if (isApiError(err, 'LLM_DISABLED') || (isApiError(err) && err.status === 503)) {
        setDisabled('llm');
      } else if (isApiError(err) && (err.status === 501 || err.status === 404)) {
        setDisabled('unavailable');
      } else if (isApiError(err, 'LLM_RATE_LIMITED') || (isApiError(err) && err.status === 429)) {
        setNotice(t('errors.llmRateLimited'));
      } else if (isApiError(err, 'LLM_ERROR') || (isApiError(err) && err.status === 502)) {
        setNotice(t('errors.llmError'));
      } else {
        setNotice(describeError(err, t));
      }
    } finally {
      setBusy(false);
    }
  }

  async function onClear() {
    setClearing(true);
    setNotice(null);
    try {
      await clearScoutHistory();
      setItems([]);
      setConfirmClear(false);
    } catch (err) {
      setNotice(describeError(err, t));
    } finally {
      setClearing(false);
    }
  }

  return (
    <>
      <h1>{t('scout.title')}</h1>
      <p className="muted">{t('scout.intro')}</p>

      {disabled === 'llm' && <Alert kind="warn">{t('scout.disabled')}</Alert>}
      {disabled === 'unavailable' && <Alert kind="warn">{t('scout.unavailable')}</Alert>}

      <section className={disabled ? 'chat panel is-disabled' : 'chat panel'} aria-label={t('scout.title')}>
        <div className="chat-toolbar">
          {history.status === 'error' ? <span className="muted small">{t('scout.historyError')}</span> : <span />}
          {items.length > 0 &&
            (confirmClear ? (
              <span className="button-row">
                <span className="small">{t('scout.confirmClear')}</span>
                <button type="button" className="btn btn-small btn-danger" disabled={clearing} onClick={onClear}>
                  {clearing ? t('common.working') : t('scout.confirmClearButton')}
                </button>
                <button type="button" className="btn btn-small" disabled={clearing} onClick={() => setConfirmClear(false)}>
                  {t('common.cancel')}
                </button>
              </span>
            ) : (
              <button type="button" className="btn btn-small" disabled={busy} onClick={() => setConfirmClear(true)}>
                {t('scout.clear')}
              </button>
            ))}
        </div>
        <ol className="chat-log" ref={logRef} aria-live="polite">
          {history.status === 'loading' && !history.data && (
            <li>
              <Loading />
            </li>
          )}
          {history.status !== 'loading' && items.length === 0 && <li className="chat-empty muted">{t('scout.empty')}</li>}
          {items.map((m) =>
            m.role === 'tool' ? (
              <li key={m.key} className="chat-tool">
                <ToolCallLine call={m.call} />
              </li>
            ) : (
              <li key={m.key} className={`chat-msg chat-${m.role}`}>
                <span className="chat-author">{m.role === 'user' ? t('scout.you') : t('scout.bot')}</span>
                {/* LLM output and user input are plain text. */}
                <p>{m.text}</p>
              </li>
            ),
          )}
          {busy && (
            <li className="chat-msg chat-assistant typing">
              <span className="chat-author">{t('scout.bot')}</span>
              <p>{t('scout.thinking')}</p>
            </li>
          )}
        </ol>
        {notice && <Alert kind="warn">{notice}</Alert>}
        <form className="chat-form" onSubmit={onSubmit}>
          <label htmlFor="scout-input" className="visually-hidden">
            {t('scout.inputLabel')}
          </label>
          <textarea
            id="scout-input"
            rows={2}
            value={input}
            disabled={Boolean(disabled)}
            placeholder={t('scout.placeholder')}
            aria-describedby="scout-input-count"
            aria-invalid={tooLong}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={Boolean(disabled) || busy || !input.trim() || tooLong}
          >
            {t('scout.send')}
          </button>
        </form>
        <span id="scout-input-count" className={tooLong ? 'counter over' : 'counter'}>
          {tooLong
            ? t('scout.tooLong', { max: SCOUT_MESSAGE_MAX })
            : t('common.charCount', { count: input.length, max: SCOUT_MESSAGE_MAX })}
        </span>
      </section>
    </>
  );
}
