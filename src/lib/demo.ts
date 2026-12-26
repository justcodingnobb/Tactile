import type { StatsSnapshot } from "../types";
import demo from "../../crates/tactile-core/src/demo.json";

export const demoStats = demo as StatsSnapshot;

export function makeEmptyStats(): StatsSnapshot {
  return {
    range: null,
    comparison_range: null,
    totals: {
      distance_px: 0,
      distance_km: 0,
      key_presses: 0,
      shortcut_presses: 0,
      shortcut_ratio: 0,
      clicks: 0,
      active_seconds: 0,
      wheel_up: 0,
      wheel_down: 0,
      left_clicks: 0,
      right_clicks: 0,
      middle_clicks: 0,
      side1_clicks: 0,
      side2_clicks: 0,
      other_clicks: 0,
    },
    comparison: {
      distance_ratio: null,
      key_ratio: null,
      click_ratio: null,
      active_ratio: null,
    },
    series: [],
    hourly: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      events: 0,
      active_seconds: 0,
    })),
    keys: [],
    buttons: [
      { button: "left", count: 0 },
      { button: "right", count: 0 },
      { button: "middle", count: 0 },
      { button: "side1", count: 0 },
      { button: "side2", count: 0 },
      { button: "other_side", count: 0 },
    ],
    data_coverage: null,
  };
}
