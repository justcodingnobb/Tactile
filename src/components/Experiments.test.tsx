import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { todayIso } from "../lib/format";
import type { Experiment, Sample } from "../lib/studies";
import { Experiments } from "./Experiments";

const before: Sample = {
  start: "2026-11-01", end: "2026-11-07", recorded_days: 7,
  key_presses: 2000, clicks: 60, shortcut_presses: 200, arrows: 300,
  distance_px: 8000, active_seconds: 310,
};
const after = {
  ...before, start: "2026-11-08", end: "2026-11-14", key_presses: 1000,
  clicks: 20, arrows: 100, distance_px: 3000,
};
const experiment: Experiment = { id: 1, goal: "mouse", before, after, days: 7, complete: true };
const controls = { demo: false, busy: false, language: "en", onAction: vi.fn(async () => true) } as const;

describe("Experiments", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("uses local calendar bounds and creates the selected experiment", async () => {
    const user = userEvent.setup();
    render(<Experiments {...controls} experiments={[]} />);
    const earliest = new Date();
    earliest.setDate(earliest.getDate() - 365);
    const date = screen.getByLabelText("Start date");
    expect(date).toHaveAttribute("min", todayIso(earliest));
    expect(date).toHaveAttribute("max", todayIso());
    expect(date).toHaveValue(todayIso());
    await user.selectOptions(screen.getByRole("combobox"), "travel");
    await user.click(screen.getByRole("radio", { name: "28d" }));
    await user.click(screen.getByText("Create experiment"));
    expect(controls.onAction).toHaveBeenCalledExactlyOnceWith({
      type: "create", goal: "travel", start: todayIso(), days: 28,
    });
  });

  it.each([
    ["mouse", "-10 clicks"],
    ["travel", "-1,000 px"],
    ["shortcuts", "+10 pp"],
    ["navigation", "-5 pp"],
  ] as const)("shows the normalized %s difference and full dates", (goal, change) => {
    render(<Experiments {...controls} experiments={[{ ...experiment, goal }]} />);
    expect(screen.getByText("Change").parentElement).toHaveTextContent(change);
    expect(screen.getByText("2026-11-01 – 2026-11-07")).toBeVisible();
    expect(screen.getByText("2026-11-08 – 2026-11-14")).toBeVisible();
    expect(screen.getAllByText("Days recorded · 7")).toHaveLength(2);
    expect(screen.getByText("Complete")).toBeVisible();
  });

  it("explains missing records, incomplete days and undefined values", () => {
    render(<Experiments {...controls} language="zh" experiments={[{
      ...experiment, complete: false, before: { ...before, recorded_days: 0 },
      after: { ...after, key_presses: 0 },
    }]} />);
    expect(screen.getByText("进行中")).toBeVisible();
    expect(screen.getByText(/今天尚未结束/)).toBeVisible();
    expect(screen.getByText(/部分日期没有记录/)).toBeVisible();
    expect(screen.getByText(/未记录击键/)).toBeVisible();
    expect(screen.getAllByText("—")).toHaveLength(3);
  });

  it("resets confirmation when switching and deletes only the confirmed selection", async () => {
    const user = userEvent.setup();
    render(<Experiments {...controls} experiments={[experiment, { ...experiment, id: 2, goal: "travel" }]} />);
    await user.click(screen.getByText("Delete experiment"));
    await user.selectOptions(screen.getByRole("combobox"), "2");
    expect(screen.queryByText("Confirm deletion")).toBeNull();
    await user.click(screen.getByText("Delete experiment"));
    await user.click(screen.getByText("Cancel"));
    expect(controls.onAction).not.toHaveBeenCalled();
    await user.click(screen.getByText("Delete experiment"));
    await user.click(screen.getByText("Confirm deletion"));
    expect(controls.onAction).toHaveBeenCalledExactlyOnceWith({ type: "delete", id: 2 });
  });

  it("keeps demo comparisons read-only", () => {
    render(<Experiments {...controls} demo experiments={[experiment]} />);
    expect(screen.getByText("Change")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
