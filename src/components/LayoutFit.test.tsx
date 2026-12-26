import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeEmptyStats } from "../lib/demo";
import { layoutFit, layouts } from "../lib/layoutFit";
import { LayoutFit } from "./LayoutFit";

const key = (key_id: string, count: number) => ({ key_id, count, label: key_id.toUpperCase() });
const props = {
  language: "en" as const, busy: false, demo: false, simulation: null,
  onAction: vi.fn(async () => true),
  stats: { ...makeEmptyStats(), keys: [key("a", 80), key("arrow_left", 15), key("f1", 5)] },
};
const running = {
  layout: "60" as const, started_at: "2026-12-26T01:00:00Z", ended_at: null,
  keys: [key("b", 4), key("home", 6)],
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LayoutFit", () => {
  it("weights dedicated keys by frequency across the six templates", () => {
    const keys = [key("a", 100), key("numpad2", 1), key("home", 2), key("insert", 4),
      key("f12", 8), key("arrow_right", 16), key("end", 32), key("backquote", 64)];
    expect(layouts.map(layout => layoutFit(keys, layout).covered)).toEqual([227, 189, 226, 222, 148, 100]);
  });

  it("merges old and current F keys and excludes unrecognized IDs", () => {
    const report = layoutFit([key("key_f704", 2), key("F1", 5), key("key_F70F", 8),
      key("key_f710", 10), key("numpad_custom", 20)], "65");
    expect(report).toMatchObject({ missed: 15, total: 15, excluded: 30, missing: [key("f12", 8), key("f1", 7)] });
  });

  it("shows excluded samples without implying perfect coverage", () => {
    render(<LayoutFit {...props} language="zh" stats={{ ...props.stats, keys: [key("key_unknown", 5)] }} />);
    expect(screen.getByText(/暂无可评估.*排除 5 次/)).toBeVisible();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("starts the selected template with its missing press counts", () => {
    render(<LayoutFit {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /^60 / }));
    expect(screen.getByRole("button", { pressed: true })).toHaveTextContent("80.0%");
    expect(screen.getByText("ARROW_LEFT").parentElement).toHaveTextContent("× 15");
    fireEvent.click(screen.getByText("Start simulation"));
    expect(props.onAction).toHaveBeenCalledWith({ type: "start", layout: "60" });
  });

  it("keeps the running session separate, stops and requires confirmation before deletion", () => {
    const { rerender } = render(<LayoutFit {...props} simulation={running} />);
    fireEvent.click(screen.getByRole("button", { name: /^104 / }));
    expect(screen.getByText(/Direct 40.0% · 4 \/ 10/)).toBeVisible();
    expect(screen.getByText(/Small sample/)).toBeVisible();
    expect(screen.getByText(/Now/)).toBeVisible();
    fireEvent.click(screen.getByText("Stop simulation"));
    expect(props.onAction).toHaveBeenCalledWith({ type: "stop" });
    rerender(<LayoutFit {...props} simulation={{ ...running, ended_at: "2026-12-26T02:00:00Z" }} />);
    expect(screen.queryByText(/Now|Start simulation/)).toBeNull();
    fireEvent.click(screen.getByText("Delete simulation"));
    fireEvent.click(screen.getByText("Cancel"));
    fireEvent.click(screen.getByText("Delete simulation"));
    expect(props.onAction).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Confirm deletion"));
    expect(props.onAction).toHaveBeenLastCalledWith({ type: "discard" });
  });

  it("allows comparisons in demo mode while disabling writes", () => {
    render(<LayoutFit {...props} demo />);
    fireEvent.click(screen.getByRole("button", { name: /^65 / }));
    expect(screen.getByText("Layout simulation · 65")).toBeVisible();
    expect(screen.getByText("Start simulation")).toBeDisabled();
  });
});
