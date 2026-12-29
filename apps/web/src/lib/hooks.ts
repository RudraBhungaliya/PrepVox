'use client';

import { useCallback, useEffect, useState } from 'react';
import { messageOf } from './api';

export type Load<T> = { data: T | null; error: string | null; reload: () => void };

/** Loads data for `key`, ignoring replies that arrive after the key changes. */
export function useLoad<T>(key: string, load: () => Promise<T>): Load<T> {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let current = true;
    setState({ data: null, error: null });
    load().then(
      (data) => current && setState({ data, error: null }),
      (error: unknown) => current && setState({ data: null, error: messageOf(error) }),
    );
    return () => {
      current = false;
    };
    // `load` is rebuilt on every render; `key` identifies the request.
  }, [key, attempt]);
  return { ...state, reload: useCallback(() => setAttempt((n) => n + 1), []) };
}

/** Runs one action at a time and keeps its error message for display. */
export function useAction(): {
  busy: boolean;
  error: string | null;
  setError: (message: string | null) => void;
  run: (work: () => Promise<void>) => Promise<void>;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
      return;
    }
    setBusy(false);
  }, []);
  return { busy, error, setError, run };
}
