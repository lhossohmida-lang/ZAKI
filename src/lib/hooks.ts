import { useCallback, useEffect, useRef, useState } from 'react';
import type { Page } from '../../shared/types';
import { errMsg } from './api';

export function useDebounced<T>(value: T, ms = 200): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Keyset/offset paginated loader. Never loads everything: first page on mount/when deps
 * change, next page only when the list asks for it (scroll near the end).
 */
export function usePaged<T>(fetcher: (cursor: number | null) => Promise<Page<T>>, deps: unknown[]) {
  const [rows, setRows] = useState<T[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const gen = useRef(0);
  const busy = useRef(false);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;

  const load = useCallback(async (reset: boolean, cur: number | null) => {
    const g = reset ? ++gen.current : gen.current;
    if (busy.current && !reset) return;
    busy.current = true;
    setLoading(true);
    setError('');
    try {
      const page = await fetchRef.current(reset ? null : cur);
      if (g !== gen.current) return;
      setRows((r) => (reset ? page.rows : [...r, ...page.rows]));
      setCursor(page.nextCursor);
      setHasMore(page.nextCursor != null);
    } catch (e) {
      if (g === gen.current) setError(errMsg(e));
    } finally {
      if (g === gen.current) {
        busy.current = false;
        setLoading(false);
      }
    }
  }, []);

  const reload = useCallback(() => load(true, null), [load]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), deps);

  const loadMore = useCallback(() => {
    if (hasMore && !busy.current) void load(false, cursor);
  }, [hasMore, cursor, load]);

  const patch = useCallback((fn: (rows: T[]) => T[]) => setRows(fn), []);

  return { rows, loading, hasMore, error, loadMore, reload, patch };
}

/** Run an async loader, re-run when deps change. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const gen = useRef(0);
  const reload = useCallback(async () => {
    const g = ++gen.current;
    setLoading(true);
    setError('');
    try {
      const d = await fnRef.current();
      if (g === gen.current) setData(d);
    } catch (e) {
      if (g === gen.current) setError(errMsg(e));
    } finally {
      if (g === gen.current) setLoading(false);
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), deps);
  return { data, loading, error, reload, setData };
}

export function useElementSize<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}

/** Global keyboard shortcuts (F-keys etc.). Handler map is read fresh each time. */
export function useHotkeys(map: Record<string, (e: KeyboardEvent) => void>) {
  const ref = useRef(map);
  ref.current = map;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const key = (e.ctrlKey ? 'Ctrl+' : '') + e.key;
      const fn = ref.current[key];
      if (fn) {
        e.preventDefault();
        fn(e);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
}

/**
 * USB barcode scanners type very fast then press Enter. Capture that when focus is
 * NOT in a text field (inside inputs the input's own Enter handler deals with it).
 */
export function useBarcodeScanner(onScan: (code: string) => void) {
  const cb = useRef(onScan);
  cb.current = onScan;
  useEffect(() => {
    let buf = '';
    let last = 0;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const now = Date.now();
      if (now - last > 60) buf = '';
      last = now;
      if (e.key === 'Enter') {
        if (buf.length >= 4) {
          e.preventDefault();
          cb.current(buf);
        }
        buf = '';
      } else if (e.key.length === 1) {
        buf += e.key;
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
}
