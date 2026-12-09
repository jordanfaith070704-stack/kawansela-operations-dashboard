"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { LiveSnapshot } from "@/lib/coach-live";

export function useCoachLive(locationId: string) {
  const [data, setData] = useState<LiveSnapshot | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const reload = useRef<() => void>(() => {});
  const refresh = useCallback(() => reload.current(), []);
  useEffect(() => {
    const client = createClient();
    let disposed = false;
    let request: AbortController | null = null;
    let pending = false;
    let debounce: number | undefined;
    let channel: ReturnType<typeof client.channel> | null = null;
    let snapshotDay: string | undefined;
    let localDate: Intl.DateTimeFormat | undefined;
    setData(null);
    setStale(false);
    async function read() {
      if (disposed || document.hidden) return;
      if (localDate && snapshotDay !== localDate.format(new Date()))
        setData(null);
      if (!navigator.onLine) {
        setStale(true);
        return;
      }
      if (request) {
        pending = true;
        return;
      }
      const controller = new AbortController();
      request = controller;
      setBusy(true);
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      try {
        const result = await client
          .rpc("get_kawan_coach_live", { p_location_id: locationId })
          .abortSignal(controller.signal);
        if (disposed) return;
        const snapshot = result.data as LiveSnapshot | null;
        if (
          result.error ||
          !snapshot ||
          !Array.isArray(snapshot.drinks) ||
          !Array.isArray(snapshot.leaders)
        ) {
          // An account which lost access must not retain its previous figures.
          if (
            result.error?.code === "42501" ||
            result.status === 401 ||
            result.status === 403
          )
            setData(null);
          throw Error("Live snapshot unavailable");
        }
        localDate = new Intl.DateTimeFormat("sv-SE", {
          timeZone: snapshot.timezone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        });
        snapshotDay = snapshot.date;
        setData(snapshot);
        setStale(false);
      } catch {
        if (!disposed) setStale(true);
      } finally {
        clearTimeout(timeout);
        request = null;
        if (!disposed) {
          setBusy(false);
          if (pending) {
            pending = false;
            schedule();
          }
        }
      }
    }
    function schedule() {
      if (disposed || document.hidden || debounce !== undefined) return;
      debounce = window.setTimeout(() => {
        debounce = undefined;
        void read();
      }, 180);
    }
    function visibility() {
      if (document.hidden) {
        if (channel) {
          void client.removeChannel(channel);
          channel = null;
        }
        return;
      }
      if (navigator.onLine && !channel) {
        channel = client.channel("kawan-coach:" + locationId, {
          config: { private: true },
        });
        channel
          .on("broadcast", { event: "refresh" }, schedule)
          .subscribe((status) => {
            if (status === "SUBSCRIBED") schedule();
          });
      }
      void read();
    }
    function offline() {
      setStale(true);
      request?.abort();
    }
    reload.current = () => {
      void read();
    };
    visibility();
    const timer = window.setInterval(() => {
      if (!document.hidden) void read();
    }, 15000);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", visibility);
    window.addEventListener("online", visibility);
    window.addEventListener("offline", offline);
    return () => {
      disposed = true;
      reload.current = () => {};
      request?.abort();
      window.clearInterval(timer);
      window.clearTimeout(debounce);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", visibility);
      window.removeEventListener("online", visibility);
      window.removeEventListener("offline", offline);
      if (channel) void client.removeChannel(channel);
    };
  }, [locationId]);
  return { data, stale, busy, refresh };
}
