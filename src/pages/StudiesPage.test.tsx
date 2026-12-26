import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { demoStats } from "../lib/demo";
import * as ipc from "../lib/ipc";
import { StudiesPage } from "./StudiesPage";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("previews a comparison without allowing real mutations in demo", async () => {
  const user = userEvent.setup();
  render(<StudiesPage demo stats={demoStats} language="zh" />);
  expect(await screen.findByRole("button", { name: "开始模拟" })).toBeDisabled();
  await user.click(screen.getByRole("radio", { name: "习惯实验" }));
  expect(screen.getByText("已完成")).toBeVisible();
  expect(screen.queryByRole("button", { name: "删除实验" })).toBeNull();
  await expect(ipc.studyAction({ type: "stop" }, true)).rejects.toThrow("Read-only");
});

it("loads, starts a simulation and leaves the previous result on failed stop", async () => {
  const user = userEvent.setup();
  const command = vi.spyOn(ipc, "studyAction")
    .mockResolvedValueOnce({ simulation: null, experiments: [] })
    .mockResolvedValueOnce({
      simulation: { layout: "75", started_at: "2026-10-21T12:00:00Z", ended_at: null, keys: [] },
      experiments: [],
    })
    .mockRejectedValueOnce(new Error("storage"));
  render(<StudiesPage demo={false} stats={demoStats} language="en" />);
  await user.click(await screen.findByRole("button", { name: "Start simulation" }));
  expect(command).toHaveBeenCalledWith({ type: "start", layout: "75" }, false);
  await user.click(await screen.findByRole("button", { name: "Stop simulation" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.getByRole("button", { name: "Stop simulation" })).toBeEnabled();
});
