import { describe, expect, it } from "vitest";
import {
  compactNumber,
  formatDistance,
  formatDuration,
  formatRatio,
  resolveLanguage,
} from "./format";

describe("language resolution", () => {
  it("follows a Chinese system locale when preference is system", () => {
    expect(resolveLanguage("system", "zh-CN")).toBe("zh");
  });

  it("honors an explicit English override", () => {
    expect(resolveLanguage("en", "zh-CN")).toBe("en");
  });
});

describe("metric formatting", () => {
  it("uses compact notation for large counts", () => {
    expect(compactNumber(48_219, "en")).toContain("48");
  });

  it("shows a readable minute duration", () => {
    expect(formatDuration(3_900, "en")).toBe("1h 5m");
  });

  it("labels no comparison baseline explicitly", () => {
    expect(formatRatio(null)).toBe("—");
  });

  it("keeps sub-kilometer distance in meters", () => {
    expect(formatDistance(0.042, "en")).toContain("m");
  });
});

import { hourlyCoverage } from "./format";
import { demoStats } from "./demo";

describe("retention and fixture integrity", () => {
  it("distinguishes missing detail from partial and complete detail", () => {
    const coverage = demoStats.data_coverage!;
    expect(hourlyCoverage(coverage, "en")).toEqual({ available: true, note: null });
    expect(hourlyCoverage({ ...coverage, hourly_partial: true }, "zh").note).toContain("不完整");
    expect(hourlyCoverage({ ...coverage, hourly_start: null, hourly_end: null }, "en").available).toBe(false);
  });

  it("keeps demo counters comparable across views", () => {
    const { keys, totals, hourly } = demoStats;
    expect(keys.reduce((sum, key) => sum + key.count, 0)).toBe(totals.key_presses);
    expect(hourly.reduce((sum, row) => sum + row.events, 0)).toBe(totals.key_presses + totals.clicks);
    expect(hourly.reduce((sum, row) => sum + row.active_seconds, 0)).toBe(totals.active_seconds);
  });
});
