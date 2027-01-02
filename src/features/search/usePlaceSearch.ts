"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { defaultPlaceSearchFetcher, type PlaceSearchFetcher } from "./client";
import type { PlaceSearchErrorCode, PlaceSearchResult } from "./types";

export type PlaceSearchProximity = { lat: number; lng: number } | null;

export type UsePlaceSearchOptions = {
  /** Passive proximity bias from already-acquired in-memory GPS (never triggers a GPS permission prompt). */
  proximity?: PlaceSearchProximity;
  limit?: number;
  debounceMs?: number;
  initialQuery?: string;
  enabled?: boolean;
  fetcher?: PlaceSearchFetcher;
};

function requestKey(query: string, proximity: PlaceSearchProximity, limit: number): string {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  // Round proximity to ~1 km so minor GPS drift doesn't break duplicate suppression
  const p = proximity ? `${proximity.lat.toFixed(2)},${proximity.lng.toFixed(2)}` : "none";
  return `${q}|${p}|${limit}`;
}

/**
 * Reusable debounced autocomplete hook for global place search.
 * - Debounces typing and cancels obsolete requests via AbortController.
 * - Prevents duplicate requests for the same normalized query + proximity.
 * - Drops stale out-of-order responses via monotonic sequence tracking.
 * - Never requests GPS permissions.
 */
export function usePlaceSearch(options: UsePlaceSearchOptions = {}) {
  const {
    proximity = null,
    limit = 6,
    debounceMs = 260,
    initialQuery = "",
    enabled = true,
    fetcher = defaultPlaceSearchFetcher,
  } = options;

  const [query, setQueryState] = useState(initialQuery);
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<PlaceSearchErrorCode | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [provider, setProvider] = useState<string | null>(null);
  const [fallbackUsed, setFallbackUsed] = useState(false);
  const [attribution, setAttribution] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const lastCompletedKeyRef = useRef<string | null>(null);
  const inFlightKeyRef = useRef<string | null>(null);
  const skippedQueryRef = useRef<string | null>(initialQuery.trim().length >= 2 ? initialQuery : null);
  const fetcherRef = useRef(fetcher);
  const proximityRef = useRef(proximity);

  useEffect(() => {
    fetcherRef.current = fetcher;
    proximityRef.current = proximity;
  });

  const clearDebounce = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, []);

  const cancelInFlight = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    inFlightKeyRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      clearDebounce();
      cancelInFlight();
    };
  }, [clearDebounce, cancelInFlight]);

  const executeSearch = useCallback(
    async (rawQuery: string, opts?: { force?: boolean }) => {
      clearDebounce();
      const trimmed = rawQuery.trim();
      if (!enabled || trimmed.length < 2) {
        cancelInFlight();
        setResults([]);
        setLoading(false);
        setError(null);
        setHasSearched(false);
        setActiveIndex(-1);
        return;
      }

      const prox = proximityRef.current;
      const key = requestKey(trimmed, prox, limit);

      if (!opts?.force) {
        if (inFlightKeyRef.current === key) {
          setOpen(true);
          return;
        }
        if (lastCompletedKeyRef.current === key) {
          setOpen(true);
          return;
        }
      }

      cancelInFlight();
      const seq = ++seqRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      inFlightKeyRef.current = key;
      setLoading(true);
      setError(null);
      setOpen(true);
      setActiveIndex(-1);

      try {
        const res = await fetcherRef.current(
          {
            query: trimmed,
            limit,
            ...(prox ? { proximity: { lat: prox.lat, lng: prox.lng } } : {}),
          },
          controller.signal,
        );

        // Ignore stale or aborted responses
        if (controller.signal.aborted || seq !== seqRef.current) return;

        inFlightKeyRef.current = null;
        setLoading(false);
        setHasSearched(true);

        if (!res.ok) {
          lastCompletedKeyRef.current = null;
          setResults([]);
          setError(res.code);
          setProvider(null);
          setFallbackUsed(false);
          setAttribution(null);
          return;
        }

        lastCompletedKeyRef.current = key;
        setResults(res.data.results);
        setError(null);
        setProvider(res.data.provider ?? res.data.results[0]?.source ?? null);
        setFallbackUsed(Boolean(res.data.fallbackUsed));
        setAttribution(res.data.attribution ?? res.data.results[0]?.attribution ?? null);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError" || seq !== seqRef.current) return;
        inFlightKeyRef.current = null;
        lastCompletedKeyRef.current = null;
        setLoading(false);
        setHasSearched(true);
        setResults([]);
        setError("network_error");
      }
    },
    [enabled, limit, clearDebounce, cancelInFlight],
  );

  // Debounced autocomplete triggered on query changes
  useEffect(() => {
    if (!enabled) return;
    if (skippedQueryRef.current !== null && query === skippedQueryRef.current) {
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      clearDebounce();
      cancelInFlight();
      return;
    }

    clearDebounce();
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void executeSearch(trimmed);
    }, debounceMs);

    return clearDebounce;
  }, [query, enabled, debounceMs, executeSearch, clearDebounce, cancelInFlight]);

  const setQuery = useCallback(
    (next: string) => {
      skippedQueryRef.current = null;
      setQueryState(next);
      if (next.trim().length < 2) {
        clearDebounce();
        cancelInFlight();
        lastCompletedKeyRef.current = null;
        setResults([]);
        setError(null);
        setLoading(false);
        setOpen(false);
        setHasSearched(false);
        setActiveIndex(-1);
        setProvider(null);
        setFallbackUsed(false);
        setAttribution(null);
      }
    },
    [clearDebounce, cancelInFlight],
  );

  /** Set the input display text (e.g., after selecting a place) without firing a new search request. */
  const setQuerySilently = useCallback(
    (next: string) => {
      clearDebounce();
      cancelInFlight();
      skippedQueryRef.current = next;
      setQueryState(next);
      setOpen(false);
      setActiveIndex(-1);
    },
    [clearDebounce, cancelInFlight],
  );

  const submit = useCallback(() => {
    void executeSearch(query, { force: Boolean(error) });
  }, [executeSearch, query, error]);

  const retry = useCallback(() => {
    void executeSearch(query, { force: true });
  }, [executeSearch, query]);

  const clear = useCallback(() => {
    clearDebounce();
    cancelInFlight();
    lastCompletedKeyRef.current = null;
    skippedQueryRef.current = null;
    setQueryState("");
    setResults([]);
    setError(null);
    setLoading(false);
    setOpen(false);
    setHasSearched(false);
    setActiveIndex(-1);
    setProvider(null);
    setFallbackUsed(false);
    setAttribution(null);
  }, [clearDebounce, cancelInFlight]);

  return {
    query,
    results,
    loading,
    error,
    open,
    activeIndex,
    provider,
    fallbackUsed,
    attribution,
    hasSearched,
    setQuery,
    setQuerySilently,
    setOpen,
    setActiveIndex,
    submit,
    retry,
    clear,
  };
}
