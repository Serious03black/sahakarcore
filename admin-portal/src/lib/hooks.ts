import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type Query } from './api';
import { useToast } from '@/components/ui';

/** Detail / non-paged GET. Query key = [path, query] so invalidation by path prefix works. */
export function useGet<T = any>(path: string | null, query?: Query, opts?: { refetchInterval?: number }) {
  return useQuery<T>({
    queryKey: [path, query ?? {}],
    queryFn: () => api.get<T>(path!, query),
    enabled: !!path,
    refetchInterval: opts?.refetchInterval,
  });
}

/** Paged list with search, filters and page state (page resets when filters change). */
export function useList<T = any>(path: string, filters: Query = {}, pageSize = 20) {
  const [page, setPage] = useState(1);
  const fkey = JSON.stringify(filters);
  useEffect(() => setPage(1), [fkey]);
  const q = useQuery({
    queryKey: [path, { ...filters, page, pageSize }],
    queryFn: () => api.page<T>(path, { ...filters, page, pageSize }),
    placeholderData: keepPreviousData,
  });
  return { ...q, rows: (q.data?.data ?? []) as T[], meta: q.data?.meta, page, setPage };
}

/**
 * Mutation that refreshes all cached server state on success (balances, statuses and
 * approval inboxes are interdependent) and reports the outcome as a toast.
 */
export function useAction<A = void, R = any>(fn: (a: A) => Promise<R>, opts: { success?: string | ((r: R) => string); onDone?: (r: R) => void; silentError?: boolean } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation<R, unknown, A>({
    mutationFn: fn,
    onSuccess: (r) => {
      qc.invalidateQueries();
      if (opts.success !== undefined) toast.ok(typeof opts.success === 'function' ? opts.success(r) : opts.success);
      opts.onDone?.(r);
    },
    onError: (e) => { if (!opts.silentError) toast.err(e); },
  });
}

/** Debounced value for search boxes. */
export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Small helper for filter objects held in state. */
export function useFilters<T extends Record<string, string>>(initial: T) {
  const [f, setF] = useState<T>(initial);
  const set = (k: keyof T, v: string) => setF((x) => ({ ...x, [k]: v }));
  const search = useDebounced(f.search ?? '');
  const effective = useMemo(() => ({ ...f, search }), [f, search]);
  return { f, set, effective, reset: () => setF(initial) };
}
