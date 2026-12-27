// Outbox provider: owns the IndexedDB queue, the capture() entry
// point every screen uses, and the sync-now + auto-sync-on-reconnect
// behaviour. After a successful push it fires a window "cc-synced"
// event so every loaded screen can reload its data.
//
// A queued status change that conflicts on the server stays in the
// server's failed list AND appears in the sync-conflicts surface in
// Setup — it is never dropped from the local queue silently: failed
// captures stay queued locally until the conflict is resolved (or the
// capture is applied), so the "to sync" badge keeps showing them.
"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { pushCaptures } from "@/lib/actions/sync";
import {
  idbAddCapture,
  idbListCaptures,
  idbRemoveCaptures,
  type Capture,
  type CaptureKind,
} from "@/lib/outbox";
import { errText, newClientId } from "@/lib/helpers";

export type CaptureFn = (kind: CaptureKind, payload: Record<string, unknown>) => Promise<void>;

interface OutboxValue {
  captures: Capture[];
  pendingCount: number;
  syncing: boolean;
  lastSyncError: string | null;
  capture: CaptureFn;
  syncNow: () => Promise<void>;
  refresh: () => Promise<void>;
}

const OutboxContext = createContext<OutboxValue | null>(null);

export function useOutbox(): OutboxValue {
  const ctx = useContext(OutboxContext);
  if (!ctx) throw new Error("useOutbox must be used inside <OutboxProvider>.");
  return ctx;
}

export function OutboxProvider({ children }: { children: ReactNode }) {
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const syncingRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setCaptures(await idbListCaptures());
    } catch {
      setCaptures([]);
    }
  }, []);

  const syncNow = useCallback(async () => {
    if (syncingRef.current) return;
    const list = await idbListCaptures().catch(() => [] as Capture[]);
    if (list.length === 0) {
      setCaptures([]);
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const res = await pushCaptures({ captures: list });
      const failedIds = new Set(
        res.results.filter((r) => r.status === "failed").map((r) => r.clientId),
      );
      const appliedIds = list
        .filter((c) => !failedIds.has(c.clientId))
        .map((c) => c.clientId);
      await idbRemoveCaptures(appliedIds);
      const remaining = await idbListCaptures();
      setCaptures(remaining);
      setLastSyncError(null);
      if (appliedIds.length > 0) {
        window.dispatchEvent(new CustomEvent("cc-synced"));
      }
    } catch (e) {
      // Offline or server unreachable: captures stay queued; the badge
      // keeps showing them. No silent loss.
      setLastSyncError(errText(e));
      setCaptures(list);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    void syncNow();
    const onOnline = () => void syncNow();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [syncNow]);

  const capture = useCallback<CaptureFn>(
    async (kind, payload) => {
      const item: Capture = {
        clientId: newClientId(),
        kind,
        payload,
        queuedAt: Date.now(),
      };
      await idbAddCapture(item);
      setCaptures((prev) => [...prev, item]);
      await syncNow();
    },
    [syncNow],
  );

  return (
    <OutboxContext.Provider
      value={{
        captures,
        pendingCount: captures.length,
        syncing,
        lastSyncError,
        capture,
        syncNow,
        refresh,
      }}
    >
      {children}
    </OutboxContext.Provider>
  );
}

// Perf (Dec 27, 2026): in-memory stale-while-revalidate cache so
// returning to a screen shows its data instantly while fresh data
// loads behind it, instead of a blank "Loading…" every navigation.
const loadCache = new Map<string, unknown>();

/** Reloads server data on mount, on demand, and after every sync. */
export function useLoad<T>(fn: () => Promise<T>, cacheKey?: string) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const key = cacheKey ?? fn.toString();
  const cached = loadCache.get(key) as T | undefined;
  const [data, setData] = useState<T | null>(cached ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(cached === undefined);

  const hasData = useRef(cached !== undefined);
  const reload = useCallback(async () => {
    // Only the first load shows a loading stub. Background reloads
    // keep the current content on screen — swapping a tall list for
    // "Loading…" collapses the page and the scroll position jumps
    // (Rob: answering an Advisor alert landed him on Billing).
    if (!hasData.current) setLoading(true);
    try {
      const fresh = await fnRef.current();
      loadCache.set(key, fresh);
      setData(fresh);
      hasData.current = true;
      setError(null);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const onSync = () => void reload();
    window.addEventListener("cc-synced", onSync);
    return () => window.removeEventListener("cc-synced", onSync);
  }, [reload]);

  return { data, error, loading, reload };
}
