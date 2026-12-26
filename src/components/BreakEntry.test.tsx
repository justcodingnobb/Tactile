import { afterEach, expect, it, vi } from "vitest";

const { loadApp, render } = vi.hoisted(() => ({
  loadApp: vi.fn(() => ({ default: () => null })),
  render: vi.fn(),
}));
vi.mock("../App", () => loadApp());
vi.mock("react-dom/client", () => ({ createRoot: () => ({ render }) }));

afterEach(() => {
  history.replaceState(null, "", "/");
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("lang");
  vi.resetModules();
  vi.clearAllMocks();
});

it("loads only the reminder for the independent window", async () => {
  history.replaceState(null, "", "/?break=1&language=zh&theme=dark");
  await import("../main");
  expect(loadApp).not.toHaveBeenCalled();
  expect(document.documentElement.lang).toBe("zh");
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(render).toHaveBeenCalledOnce();
});

it("keeps the regular app entry for incomplete window parameters", async () => {
  history.replaceState(null, "", "/?break=1&language=zh");
  await import("../main");
  expect(loadApp).toHaveBeenCalledOnce();
  expect(render).toHaveBeenCalledOnce();
});
