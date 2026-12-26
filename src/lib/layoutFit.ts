import type { KeyCount } from "../types";
import type { Layout } from "./studies";

export const layouts: Layout[] = ["104", "98", "87", "75", "65", "60"];

const main = [
  ..."abcdefghijklmnopqrstuvwxyz0123456789",
  "space", "enter", "tab", "escape", "backspace", "minus", "equal",
  "bracket_left", "bracket_right", "semicolon", "quote", "backslash",
  "comma", "period", "slash", "capslock", "shift", "shift_right",
  "control", "control_right", "alt", "alt_right", "meta", "meta_right",
];
const fRow = Array.from({ length: 12 }, (_, i) => `f${i + 1}`);
const legacy = new Map(fRow.map((id, i) => [`key_${(0xf704 + i).toString(16)}`, id]));
const arrows = ["arrow_up", "arrow_down", "arrow_left", "arrow_right"];
const pad = [
  ...Array.from({ length: 10 }, (_, i) => `numpad${i}`),
  "numlock", "numpad_divide", "numpad_multiply", "numpad_minus",
  "numpad_plus", "numpad_decimal", "numpad_enter",
];
const compact = [...main, ...arrows, "delete", "pageup", "pagedown"];
const functionRow = [...compact, ...fRow, "backquote"];
const tkl = [...functionRow, "home", "end", "insert", "printscreen", "scrolllock", "pause"];

const direct: Record<Layout, Set<string>> = {
  "104": new Set([...tkl, ...pad]),
  "98": new Set([...functionRow, ...pad]),
  "87": new Set(tkl),
  "75": new Set([...functionRow, "home", "end"]),
  "65": new Set([...compact, "end"]),
  "60": new Set(main),
};

export function layoutFit(keys: KeyCount[], layout: Layout) {
  let covered = 0;
  let excluded = 0;
  let missed = 0;
  const missing = new Map<string, KeyCount>();
  for (const key of keys) {
    if (!key.count) continue;
    const raw = key.key_id.toLowerCase();
    const id = legacy.get(raw) ?? raw;
    if (!direct["104"].has(id)) {
      excluded += key.count;
    } else if (direct[layout].has(id)) {
      covered += key.count;
    } else {
      missed += key.count;
      missing.set(id, {
        key_id: id,
        label: fRow.includes(id) ? id.toUpperCase() : key.label,
        count: (missing.get(id)?.count ?? 0) + key.count,
      });
    }
  }
  return {
    layout, covered, missed, excluded, total: covered + missed,
    missing: [...missing.values()].sort((a, b) => b.count - a.count),
  };
}
