import { useCallback, useEffect, useRef, useState } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { makeEmptyStats } from "../lib/demo";
import { applyPulse, hasCounts } from "../lib/live";
import { liveBus } from "../lib/liveBus";
import {
  emptyHeatmap,
  getDashboard,
  onLivePulse,
  onStatsFlushed,
  setLiveEnabled,
} from "../lib/ipc";
import { todayIso } from "../lib/format";
import type { Heatmap, LivePulse, StatsRequest, StatsSnapshot } from "../types";

/** Re-query after a flush at most this often; live pulses fill the gap. */
const FLUSH_REFRESH_MS = 10_000;
const DAY_CHECK_MS = 60_000;
/** Pulses kept for re-application after a refresh; bounded for long sessions. */
const PULSE_BUFFER_LIMIT = 2_000;

interface View {
  stats: StatsSnapshot;
  heatmap: Heatmap;
  seq: number;
}

// Merge each day's deltas once per paint. A refresh racing a pending paint
// may already include some of them, so filter by sequence before grouping.
function mergeBatch(view: View, pulses: LivePulse[]): View {
  const days = new Map<string, LivePulse>();
  for (const pulse of pulses) {
    if (!pulse.date || pulse.seq <= view.seq) continue;
    let batch = days.get(pulse.date);
    if (!batch) {
      batch = { ...pulse, presses: [...pulse.presses], buttons: [...pulse.buttons], click_cells: [...pulse.click_cells] };
      days.set(pulse.date, batch);
    } else {
      batch.seq = Math.max(batch.seq, pulse.seq);
      batch.presses.push(...pulse.presses);
      batch.buttons.push(...pulse.buttons);
      batch.click_cells.push(...pulse.click_cells);
      batch.shortcut_presses += pulse.shortcut_presses;
      batch.distance_px += pulse.distance_px;
      batch.wheel_up += pulse.wheel_up;
      batch.wheel_down += pulse.wheel_down;
    }
  }
  let next = view;
  for (const batch of days.values()) {
    const update = applyPulse(next.stats, next.heatmap, batch, view.seq);
    if (update) next = { ...update, seq: Math.max(next.seq, batch.seq) };
  }
  return next;
}

/** Subscribes to a Tauri event for the lifetime of the component. */
function useSubscription(subscribe: () => Promise<UnlistenFn>) {
  useEffect(() => {
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    subscribe()
      .then((fn) => (disposed ? fn() : (unlisten = fn)))
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [subscribe]);
}

/**
 * Loads statistics for `request` and keeps them current:
 * - animations run immediately and dashboard counts are batched,
 * - stored data is re-queried after flushes, on focus and when the day rolls,
 * - pulses received while a query is in flight are re-applied to its result,
 *   using `live_seq` so nothing is counted twice.
 */
export function useDashboard(request: StatsRequest, reloadKey: string) {
  const [view, setView] = useState<View>(() => ({
    stats: makeEmptyStats(),
    heatmap: emptyHeatmap(),
    seq: 0,
  }));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pendingLive = useRef<number | null>(null);
  const queued = useRef<LivePulse[]>([]);
  const buffer = useRef<LivePulse[]>([]);
  const generation = useRef(0);
  const lastRefresh = useRef(0);
  const pendingRefresh = useRef<number | null>(null);
  const requestRef = useRef(request);
  requestRef.current = request;

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    lastRefresh.current = Date.now();
    try {
      const dashboard = await getDashboard(requestRef.current);
      if (current !== generation.current) {
        return;
      }
      buffer.current = buffer.current.filter((pulse) => pulse.seq > dashboard.live_seq);
      setView(mergeBatch({ stats: dashboard.stats, heatmap: dashboard.heatmap, seq: dashboard.live_seq }, buffer.current));
      setError(null);
    } catch (cause) {
      if (current === generation.current) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (current === generation.current) {
        setLoading(false);
      }
    }
  }, []);

  const scheduleRefresh = useCallback(() => {
    if (pendingRefresh.current !== null || (requestRef.current.end ?? todayIso()) < todayIso()) {
      return;
    }
    const wait = Math.max(0, FLUSH_REFRESH_MS - (Date.now() - lastRefresh.current));
    pendingRefresh.current = window.setTimeout(() => {
      pendingRefresh.current = null;
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }, wait);
  }, [refresh]);

  // Reload whenever the range or data source changes.
  const requestKey = JSON.stringify(request);
  useEffect(() => {
    buffer.current = [];
    queued.current = [];
    setLoading(true);
    setView({ stats: makeEmptyStats(), heatmap: emptyHeatmap(), seq: 0 });
    void refresh();
    return () => {
      generation.current++;
      if (pendingLive.current !== null) window.clearTimeout(pendingLive.current);
      if (pendingRefresh.current !== null) window.clearTimeout(pendingRefresh.current);
      pendingRefresh.current = pendingLive.current = null;
    };
  }, [requestKey, reloadKey, refresh]);

  const onPulse = useCallback(
    () =>
      onLivePulse((pulse) => {
        if (reloadKey === "demo") return;
        liveBus.emit(pulse);
        if (pulse.date && requestRef.current.end && pulse.date > requestRef.current.end) return;
        if (!hasCounts(pulse)) {
          return;
        }
        buffer.current.push(pulse);
        if (buffer.current.length > PULSE_BUFFER_LIMIT) {
          buffer.current.splice(0, buffer.current.length - PULSE_BUFFER_LIMIT);
        }
        queued.current.push(pulse);
        if (pendingLive.current === null) {
          pendingLive.current = window.setTimeout(() => {
            pendingLive.current = null;
            const batch = queued.current;
            queued.current = [];
            setView((previous) => mergeBatch(previous, batch));
          }, 150);
        }
      }),
    [reloadKey],
  );
  useSubscription(onPulse);
  const onFlushed = useCallback(
    () => onStatsFlushed(() => { if (reloadKey !== "demo") scheduleRefresh(); }),
    [reloadKey, scheduleRefresh],
  );
  useSubscription(onFlushed);

  // Live pulses only while visible; catch up when the window comes back.
  useEffect(() => {
    const sync = () => {
      const visible = document.visibilityState === "visible";
      void setLiveEnabled(visible).catch(() => undefined);
      if (visible) {
        void refresh();
      }
    };
    void setLiveEnabled(document.visibilityState === "visible").catch(() => undefined);
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      void setLiveEnabled(false).catch(() => undefined);
    };
  }, [refresh]);

  // Preset ranges move at midnight.
  useEffect(() => {
    let day = todayIso();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") {
        return;
      }
      const today = todayIso();
      if (today !== day) {
        day = today;
        void refresh();
      }
    }, DAY_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  return { ...view, loading, error, refresh };
}
