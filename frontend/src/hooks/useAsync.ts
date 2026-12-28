import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '../services/api';

export interface AsyncState<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
  /** Optimistically replace the cached value (e.g. after a mutation). */
  setData: (value: T | null) => void;
}

/**
 * Load an API resource, tracking loading / error / empty states.
 * `deps` change triggers a reload (standard useEffect semantics).
 */
export function useAsync<T>(
  loader: () => Promise<T>,
  deps: ReadonlyArray<unknown>,
): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loaderRef
      .current()
      .then((value) => {
        if (!cancelled) {
          setData(value);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          // The API layer always throws ApiError. Anything else is an unexpected
          // client-side fault — surface its message, never a raw stringified object.
          setError(
            err instanceof ApiError
              ? err
              : new ApiError(500, err instanceof Error ? err.message : String(err), 'CLIENT_ERROR'),
          );
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  return { data, error, loading, reload, setData };
}
