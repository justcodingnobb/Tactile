import { invoke } from "@tauri-apps/api/core";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { BreakPreferences } from "./BreakPreferences";
import { BreakReminder } from "./BreakReminder";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("uses opt-in defaults and preserves other fields on changes", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<BreakPreferences language="zh" demo={false} onChange={onChange} />);
  expect(screen.getByRole("switch")).not.toBeChecked();
  expect(screen.getByRole("radio", { name: "45" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "5" })).toBeChecked();
  await user.click(screen.getByRole("switch"));
  expect(onChange).toHaveBeenLastCalledWith({ enabled: true, minutes: 45, idle_minutes: 5 });
  await user.click(screen.getByRole("radio", { name: "60" }));
  expect(onChange).toHaveBeenLastCalledWith({ enabled: false, minutes: 60, idle_minutes: 5 });
  await user.click(screen.getByRole("radio", { name: "3" }));
  expect(onChange).toHaveBeenLastCalledWith({ enabled: false, minutes: 45, idle_minutes: 3 });
});

it("disables all break controls in demo mode", () => {
  render(<BreakPreferences language="en" demo onChange={vi.fn()} />);
  expect(screen.getByRole("switch")).toBeDisabled();
  for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled();
});

it.each([["5 分钟后提醒", true], ["本轮跳过", false], ["Escape", false]] as const)(
  "sends one response for %s",
  async (action, snooze) => {
    const user = userEvent.setup();
    render(<BreakReminder language="zh" />);
    if (action === "Escape") await user.keyboard("{Escape}");
    else await user.click(screen.getByRole("button", { name: action }));
    await user.keyboard("{Escape}");
    expect(invoke).toHaveBeenCalledExactlyOnceWith("respond_break", { snooze });
  },
);

it("allows retry if the window command fails", async () => {
  vi.mocked(invoke).mockRejectedValueOnce(new Error("unavailable"));
  const user = userEvent.setup();
  render(<BreakReminder language="en" />);
  await user.keyboard("{Escape}");
  expect(await screen.findByRole("alert")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Remind me in 5 min" }));
  expect(invoke).toHaveBeenLastCalledWith("respond_break", { snooze: true });
});
