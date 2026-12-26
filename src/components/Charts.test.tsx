import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActivityBand, SeriesChart } from "./Charts";

afterEach(cleanup);

function day(index: number) {
  return {
    date: new Date(Date.UTC(2026, 2, 1 + index)).toISOString().slice(0, 10),
    distance_px: 1_250_000,
    active_seconds: 5400,
    clicks: index,
    key_presses: 0,
  };
}

describe("ActivityBand", () => {
  it("uses active time for both intensity and labels even when event counts disagree", () => {
    render(<ActivityBand language="zh" data={[
      { hour: 8, active_seconds: 30, events: 100 },
      { hour: 9, active_seconds: 60, events: 1 },
    ]} />);
    expect(screen.getByTitle("8:00 · 30s").style.getPropertyValue("--intensity")).toBe("0.5");
    expect(screen.getByTitle("9:00 · 1m").style.getPropertyValue("--intensity")).toBe("1");
  });
});

describe("SeriesChart", () => {
  it("spaces calendar days evenly and breaks both the line and fill at gaps", () => {
    const { container } = render(
      <SeriesChart data={[6, 7, 9, 10].map(day)} metric="clicks" language="zh" />,
    );
    const [a, b, c] = Array.from(container.querySelectorAll("circle"), el => Number(el.getAttribute("cx")));
    expect(c - b).toBeCloseTo(2 * (b - a));
    const paths = container.querySelectorAll("path");
    expect(paths).toHaveLength(2);
    paths.forEach(path => expect(path.getAttribute("d")?.match(/M/g)).toHaveLength(2));
    const cursor = container.querySelector("rect")!;
    fireEvent.focus(cursor);
    fireEvent.keyDown(cursor, { key: "ArrowRight" });
    fireEvent.keyDown(cursor, { key: "ArrowRight" });
    expect(screen.getByText("2026-03-09 · 无记录")).toBeInTheDocument();
  });

  it("shows distance in km and allows inspecting long series without permanent dots", () => {
    const { container } = render(
      <SeriesChart data={Array.from({ length: 91 }, (_, i) => day(i))} metric="distance_px" language="en" />,
    );
    expect(container.querySelectorAll("circle")).toHaveLength(0);
    expect(screen.getByText("1 km")).toBeInTheDocument();
    const cursor = container.querySelector("rect")!;
    vi.spyOn(cursor, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 400, 200));
    fireEvent.mouseMove(cursor, { clientX: 300 });
    expect(screen.getByText("2026-04-15 · 1.25 km")).toBeInTheDocument();
    fireEvent.mouseLeave(cursor);
    expect(screen.queryByText(/2026-04-15/)).toBeNull();
  });

  it("shows hours and minutes for a single active day", () => {
    const { container } = render(
      <SeriesChart data={[day(0)]} metric="active_seconds" language="zh" />,
    );
    expect(screen.getByText("1 h")).toBeInTheDocument();
    fireEvent.focus(container.querySelector("rect")!);
    expect(screen.getByText("2026-03-01 · 1小时 30分")).toBeInTheDocument();
  });
});
