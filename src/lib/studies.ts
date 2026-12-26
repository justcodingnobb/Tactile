import type { KeyCount } from "../types";

export type Layout = "104" | "98" | "87" | "75" | "65" | "60";
export type Goal = "mouse" | "shortcuts" | "navigation" | "travel";
export type StudyAction =
  | { type: "read" }
  | { type: "start"; layout: Layout }
  | { type: "stop" }
  | { type: "discard" }
  | { type: "create"; goal: Goal; start: string; days: number }
  | { type: "delete"; id: number };

export interface Simulation {
  layout: Layout;
  started_at: string;
  ended_at: string | null;
  keys: KeyCount[];
}

export interface Sample {
  start: string;
  end: string;
  recorded_days: number;
  key_presses: number;
  clicks: number;
  shortcut_presses: number;
  arrows: number;
  distance_px: number;
  active_seconds: number;
}

export interface Experiment {
  id: number;
  goal: Goal;
  days: number;
  before: Sample;
  after: Sample;
  complete: boolean;
}

export interface Studies {
  simulation: Simulation | null;
  experiments: Experiment[];
}

export interface StudyControls {
  demo: boolean;
  busy: boolean;
  language: "en" | "zh";
  onAction: (action: StudyAction) => Promise<boolean>;
}
