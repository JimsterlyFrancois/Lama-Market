import { useEffect, useRef } from "react";
import { createRealtimeClient } from "@neon/realtime/client";
import { getAccessToken } from "./auth-client";
import { getLiveSyncQuery } from "./commerce";

let sharedClient;

function getClient() {
  const url = import.meta.env.VITE_NEON_REALTIME_URL;
  if (!url) throw new Error("VITE_NEON_REALTIME_URL n'est pas configurée.");
  if (!sharedClient) sharedClient = createRealtimeClient({ url });
  return sharedClient;
}

/**
 * Subscribe to the authenticated user's sealed change feed.
 * Private rows are filtered and sealed on the server; the browser only
 * receives identifiers and hashes, then reloads through existing APIs.
 */
export function useRealtimeSync(onChange, enabled = true) {
  const callbackRef = useRef(onChange);

  useEffect(() => {
    callbackRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || !import.meta.env.VITE_NEON_REALTIME_URL) return undefined;

    let disposed = false;
    let subscription = null;
    let timer = null;
    let refreshTimer = null;
    let refreshInFlight = false;
    let refreshQueued = false;
    let firstSnapshot = true;
    let lastSnapshot = null;

    const schedule = (fn, delay) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(fn, delay);
    };

    const refresh = async () => {
      if (disposed) return;
      if (refreshInFlight) {
        refreshQueued = true;
        return;
      }
      refreshInFlight = true;
      try {
        await callbackRef.current?.();
      } catch {
        // A failed refresh must not break the live subscription.
      } finally {
        refreshInFlight = false;
        if (refreshQueued && !disposed) {
          refreshQueued = false;
          scheduleRefresh(350);
        }
      }
    };

    const scheduleRefresh = (delay = 350) => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void refresh();
      }, delay);
    };

    const connect = async () => {
      try {
        const token = await getAccessToken().catch(() => null);
        const sealedQuery = await getLiveSyncQuery({ data: { token: token || null } });
        if (disposed) return;

        subscription = getClient().subscribe(sealedQuery);
        subscription.onChange((snapshot) => {
          if (disposed) return;
          if (snapshot.status === "error") {
            subscription?.unsubscribe();
            subscription = null;
            firstSnapshot = true;
            lastSnapshot = null;
            schedule(connect, 5000);
            return;
          }
          if (snapshot.status !== "live" || !Array.isArray(snapshot.data)) return;
          const signature = JSON.stringify(snapshot.data);
          if (firstSnapshot) {
            firstSnapshot = false;
            lastSnapshot = signature;
            return;
          }
          if (signature !== lastSnapshot) {
            lastSnapshot = signature;
            scheduleRefresh();
          }
        });
        schedule(renew, 45000);
      } catch {
        if (!disposed) schedule(connect, 10000);
      }
    };

    const renew = async () => {
      if (disposed) return;
      if (!subscription) {
        schedule(connect, 1000);
        return;
      }
      try {
        const token = await getAccessToken().catch(() => null);
        const sealedQuery = await getLiveSyncQuery({ data: { token: token || null } });
        if (disposed || !subscription) return;
        await subscription.renew(sealedQuery);
        schedule(renew, 45000);
      } catch {
        subscription?.unsubscribe();
        subscription = null;
        firstSnapshot = true;
        lastSnapshot = null;
        schedule(connect, 5000);
      }
    };

    connect();

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      if (refreshTimer) clearTimeout(refreshTimer);
      subscription?.unsubscribe();
    };
  }, [enabled]);
}
