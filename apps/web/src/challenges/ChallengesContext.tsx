import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { getChallenges } from '../api/endpoints.ts';
import type { Challenge } from '../api/types.ts';
import { useToasts } from '../components/Toasts.tsx';
import { currentLang, pickLocalized } from '../lib/format.ts';

const POLL_MS = 5000;

interface ChallengesContextValue {
  challenges: Challenge[] | null;
  error: unknown;
  reload: () => void;
}

const ChallengesContext = createContext<ChallengesContextValue | null>(null);

function SolvedToastText({ challenge }: { challenge: Challenge }) {
  const { t, i18n: inst } = useTranslation();
  return <>{t('toast.solved', { title: pickLocalized(challenge.title, currentLang(inst.resolvedLanguage)) })}</>;
}

/**
 * Polls GET /api/challenges every 5 s app-wide (contract §6). When a challenge flips to solved
 * after the first successful load, a toast is shown. Challenges already solved at first load
 * are not toasted.
 */
export function ChallengesProvider({ children }: { children: ReactNode }) {
  const { push } = useToasts();
  const [challenges, setChallenges] = useState<Challenge[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const known = useRef<Set<string> | null>(null);
  const inFlight = useRef(false);

  const poll = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const list = await getChallenges();
      const solvedNow = new Set(list.filter((c) => c.solved).map((c) => c.id));
      if (known.current) {
        for (const c of list) {
          if (c.solved && !known.current.has(c.id)) {
            push(() => <SolvedToastText challenge={c} />, 'success');
          }
        }
      }
      known.current = solvedNow;
      setChallenges(list);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      inFlight.current = false;
    }
  }, [push]);

  useEffect(() => {
    void poll();
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void poll();
    }, POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [poll]);

  const value = useMemo(() => ({ challenges, error, reload: () => void poll() }), [challenges, error, poll]);
  return <ChallengesContext.Provider value={value}>{children}</ChallengesContext.Provider>;
}

export function useChallenges(): ChallengesContextValue {
  const ctx = useContext(ChallengesContext);
  if (!ctx) throw new Error('useChallenges must be used inside <ChallengesProvider>');
  return ctx;
}
