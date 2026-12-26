import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeEmptyStats } from "../lib/demo";
import { emptyHeatmap, getDashboard, onLivePulse, onStatsFlushed } from "../lib/ipc";
import type { LivePulse } from "../types";
import { useDashboard } from "./useDashboard";

vi.mock("../lib/ipc", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/ipc")>(),
  onStatsFlushed: vi.fn(async () => () => {}),
  onLivePulse: vi.fn(async () => () => {}),
  getDashboard: vi.fn(),
}));

const day = "2026-10-26";
const pulse = (seq: number): LivePulse => ({
  seq, date: day, down: [], up: [], presses: [{ key_id: "a", label: "A", count: 1 }],
  shortcut_presses: 0, buttons: [{ button: "left", count: 1 }], click_cells: [7],
  distance_px: 2, wheel_up: 0, wheel_down: 0,
});
function dashboard(seq: number) {
  const stats = makeEmptyStats();
  stats.range = { start_local_day: day, end_local_day: day };
  stats.totals.key_presses = seq;
  return { stats, heatmap: emptyHeatmap(), live_seq: seq };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(day + "T16:00:00"));
  vi.mocked(getDashboard).mockResolvedValue(dashboard(0));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it("batches paints without replaying pulses already applied during a refresh", async () => {
  const { result } = renderHook(() => useDashboard({ preset: "today" }, "real"));
  await act(async () => {});
  const send = vi.mocked(onLivePulse).mock.calls[0][0];
  act(() => { send(pulse(1)); send(pulse(2)); });
  expect(result.current.stats.totals.key_presses).toBe(0);
  vi.mocked(getDashboard).mockResolvedValue(dashboard(1));
  await act(() => result.current.refresh());
  act(() => { send(pulse(3)); send(pulse(4)); vi.advanceTimersByTime(200); });
  expect(result.current.stats.totals.key_presses).toBe(4);
  expect(result.current.stats.series[0].key_presses).toBe(3);
  expect(result.current.heatmap.cells[7]).toBe(3);
  expect(result.current.stats.totals.distance_px).toBe(6);
});

it("skips flush queries for closed historical ranges and resets failed source switches", async () => {
  const { result, rerender } = renderHook(({ source }) =>
    useDashboard({ start: "2025-01-01", end: "2025-12-31" }, source),
    { initialProps: { source: "real" } });
  await act(async () => {});
  act(() => { vi.mocked(onStatsFlushed).mock.calls[0][0](1); vi.advanceTimersByTime(12000); });
  expect(getDashboard).toHaveBeenCalledTimes(1);
  vi.mocked(getDashboard).mockRejectedValue(new Error("load"));
  await act(async () => rerender({ source: "demo" }));
  expect(result.current.stats.range).toBeNull();
  expect(result.current.error).toBe("load");
});

it("picks up the last write after the midnight check, then stops refreshing the closed range", async () => {
  vi.setSystemTime(new Date(day + "T23:59:01"));
  const { result } = renderHook(() => useDashboard({ start: day, end: day }, "real"));
  await act(async () => {});
  const flush = vi.mocked(onStatsFlushed).mock.calls[0][0];
  await act(async () => {
    vi.advanceTimersByTime(58_000);
    vi.mocked(onLivePulse).mock.calls[0][0](pulse(1));
    vi.advanceTimersByTime(2_000);
  });
  expect(getDashboard).toHaveBeenCalledTimes(2);
  expect(result.current.stats.totals.key_presses).toBe(1);
  expect(result.current.stats.totals.active_seconds).toBe(0);

  const written = dashboard(1);
  written.stats.totals.active_seconds = 1;
  written.stats.hourly = [{ hour: 23, events: 1, active_seconds: 1 }];
  vi.mocked(getDashboard).mockResolvedValue(written);
  await act(async () => {
    vi.advanceTimersByTime(3_000);
    flush(1);
    vi.advanceTimersByTime(7_000);
  });
  expect(result.current.stats.totals).toMatchObject({ key_presses: 1, active_seconds: 1 });
  expect(result.current.stats.hourly).toEqual(written.stats.hourly);
  await act(async () => { flush(2); vi.advanceTimersByTime(12_000); });
  expect(getDashboard).toHaveBeenCalledTimes(3);
});

it("hides real stats on the first demo render and ignores late live callbacks", async () => {
  vi.mocked(getDashboard).mockResolvedValue(dashboard(42));
  const demoCounts: number[] = [];
  const { result, rerender } = renderHook(({ source }) => {
    const current = useDashboard({ preset: "today" }, source);
    if (source === "demo") demoCounts.push(current.stats.totals.key_presses);
    return current;
  }, { initialProps: { source: "real" } });
  await act(async () => {});
  expect(result.current.stats.totals.key_presses).toBe(42);
  const send = vi.mocked(onLivePulse).mock.calls[0][0];
  const flush = vi.mocked(onStatsFlushed).mock.calls[0][0];
  act(() => { send(pulse(43)); flush(43); });
  vi.mocked(getDashboard).mockResolvedValue(dashboard(0));
  await act(async () => rerender({ source: "demo" }));
  await act(async () => { send(pulse(44)); flush(44); vi.advanceTimersByTime(12_000); });
  expect(new Set(demoCounts)).toEqual(new Set([0]));
  expect(getDashboard).toHaveBeenCalledTimes(2);
});

it("discards pending paints, flushes and in-flight reads even if the post-clear query fails", async () => {
  vi.mocked(getDashboard).mockResolvedValue(dashboard(1));
  const { result } = renderHook(() => useDashboard({ preset: "today" }, "real"));
  await act(async () => {});
  let finish!: (value: ReturnType<typeof dashboard>) => void;
  vi.mocked(getDashboard).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  act(() => {
    void result.current.refresh();
    vi.mocked(onLivePulse).mock.calls[0][0](pulse(2));
    vi.mocked(onStatsFlushed).mock.calls[0][0](2);
  });
  vi.mocked(getDashboard).mockRejectedValueOnce(new Error("load"));
  await act(() => result.current.afterClear());
  await act(async () => { finish(dashboard(2)); vi.advanceTimersByTime(12_000); });
  expect(getDashboard).toHaveBeenCalledTimes(3);
  expect(result.current.stats.range).toBeNull();
  expect(result.current.error).toBe("load");
  await act(() => result.current.refresh());
  expect(result.current.stats.totals.key_presses).toBe(1);
});
