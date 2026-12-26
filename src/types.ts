export type PointerButton =
  | "left"
  | "right"
  | "middle"
  | "side1"
  | "side2"
  | "other_side";

export type CaptureStatus =
  | "active"
  | "paused"
  | "permission_required"
  | "secure_input"
  | "storage_error"
  | "hook_error";

export type ThemePreference = "system" | "light" | "dark";
export type LanguagePreference = "system" | "zh" | "en";
export type RangePreset = "today" | "week" | "month" | "year" | "custom";

export interface CaptureState {
  status: CaptureStatus;
  paused: boolean;
  message: string | null;
  secure_input: boolean;
  demo_mode: boolean;
  shortcut_error?: string | null;
}

export interface TimeRange {
  start_local_day: string;
  end_local_day: string;
}

export interface Totals {
  distance_px: number;
  distance_km: number;
  key_presses: number;
  shortcut_presses: number;
  shortcut_ratio: number;
  clicks: number;
  active_seconds: number;
  wheel_up: number;
  wheel_down: number;
  left_clicks: number;
  right_clicks: number;
  middle_clicks: number;
  side1_clicks: number;
  side2_clicks: number;
  other_clicks: number;
}

export interface Comparison {
  distance_ratio: number | null;
  key_ratio: number | null;
  click_ratio: number | null;
  active_ratio: number | null;
}

export interface SeriesPoint {
  date: string;
  distance_px: number;
  key_presses: number;
  clicks: number;
  active_seconds: number;
}

export interface HourlyPoint {
  hour: number;
  events: number;
  active_seconds: number;
}

export interface KeyCount {
  key_id: string;
  label: string;
  count: number;
}

export interface ButtonCount {
  button: PointerButton;
  count: number;
}

export interface Coverage {
  hourly_start: string | null;
  hourly_end: string | null;
  hourly_partial: boolean;
  minute_retention_hours: number;
  hour_retention_days: number;
  database_bytes: number;
}

export interface StatsSnapshot {
  range: TimeRange | null;
  comparison_range: TimeRange | null;
  totals: Totals;
  comparison: Comparison;
  series: SeriesPoint[];
  hourly: HourlyPoint[];
  keys: KeyCount[];
  buttons: ButtonCount[];
  data_coverage: Coverage | null;
}

export interface Heatmap {
  columns: number;
  rows: number;
  cells: number[];
  max_value: number;
  filtered_total: number;
}

export interface BreakSettings {
  enabled: boolean;
  minutes: number;
  idle_minutes: number;
}

export interface AppSettings {
  breaks?: BreakSettings;
  launch_at_login: boolean;
  check_updates: boolean;
  theme: ThemePreference;
  language: LanguagePreference;
  shortcuts_enabled: boolean;
  onboarding_complete: boolean;
}

export interface ShareCardConfig {
  show_active_seconds: boolean;
  show_comparison: boolean;
  show_top_key: boolean;
}

export type AppSection =
  | "overview"
  | "mouse"
  | "keyboard"
  | "trends"
  | "studies"
  | "settings";

export interface StatsRequest {
  preset?: RangePreset;
  start?: string;
  end?: string;
}

export interface PermissionState {
  granted: boolean;
  platform: string;
}

/** Real-time delta pushed by the capture worker while the window is visible. */
export interface LivePulse {
  seq: number;
  date: string | null;
  down: string[];
  up: string[];
  presses: KeyCount[];
  shortcut_presses: number;
  distance_px: number;
  buttons: ButtonCount[];
  click_cells: number[];
  wheel_up: number;
  wheel_down: number;
}

export interface Dashboard {
  stats: StatsSnapshot;
  heatmap: Heatmap;
  /** Last live pulse already included in `stats`. */
  live_seq: number;
}
