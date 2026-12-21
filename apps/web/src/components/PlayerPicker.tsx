import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isAbortError } from '../api/client.ts';
import { getPlayers } from '../api/endpoints.ts';
import type { PlayerSummary } from '../api/types.ts';
import { useFormat } from '../lib/format.ts';
import { PositionTag } from './Football.tsx';

/** Search-as-you-type player picker backed by GET /api/players?q=. */
export function PlayerPicker({
  onPick,
  excludeIds = [],
  label,
  disabled = false,
}: {
  onPick: (player: PlayerSummary) => void;
  excludeIds?: readonly number[];
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const id = useId();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PlayerSummary[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      getPlayers({ q: term, sort: 'overall', order: 'desc' }, ctrl.signal)
        .then((res) => setResults(res.items))
        .catch((err: unknown) => {
          if (!isAbortError(err)) setResults([]);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);

  const visible = results.filter((p) => !excludeIds.includes(p.id));

  return (
    <div className="player-picker">
      <label htmlFor={id}>{label ?? t('picker.label')}</label>
      <input
        id={id}
        type="search"
        value={q}
        disabled={disabled}
        placeholder={t('picker.placeholder')}
        autoComplete="off"
        onChange={(e) => setQ(e.target.value)}
      />
      {loading && <p className="muted small">{t('common.loading')}</p>}
      {!loading && q.trim().length >= 2 && visible.length === 0 && <p className="muted small">{t('picker.none')}</p>}
      {visible.length > 0 && (
        <ul className="picker-results">
          {visible.slice(0, 10).map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  onPick(p);
                  setQ('');
                  setResults([]);
                }}
              >
                <PositionTag position={p.position} />
                <span className="picker-name">{p.display_name}</span>
                <span className="muted small">
                  {p.club_short_name || p.club_name ? `${p.club_short_name ?? p.club_name} · ` : ''}
                  {p.overall} · {fmt.moneyCompact(p.market_value)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
