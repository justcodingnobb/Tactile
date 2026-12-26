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
