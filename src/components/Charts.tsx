import { useEffect, useId, useRef, useState } from "react";
import { scaleLinear, type ScaleLinear } from "d3-scale";
import { area, curveMonotoneX, line } from "d3-shape";
import type { HourlyPoint, SeriesPoint } from "../types";
import type { Language } from "../lib/format";
import { dictionary } from "../i18n";
import { compactNumber, formatDate, formatDuration, fullNumber } from "../lib/format";

type Metric = keyof Pick<
  SeriesPoint,
  "distance_px" | "key_presses" | "clicks" | "active_seconds"
>;

const dayMs = 86_400_000;

function axisUnit(metric: Metric, max: number) {
  if (metric === "distance_px") {
    return max >= 1_000_000 ? [1_000_000, " km"] as const : [1_000, " m"] as const;
  }
  if (metric === "active_seconds") {
    if (max >= 3600) return [3600, " h"] as const;
    if (max >= 60) return [60, " min"] as const;
    return [1, " s"] as const;
  }
  return [1, ""] as const;
}

function detail(point: SeriesPoint, metric: Metric, language: Language) {
  const value = point[metric];
  if (metric === "active_seconds") return formatDuration(value, language);
  if (metric === "distance_px") {
    const [scale, unit] = axisUnit(metric, value);
    return Number((value / scale).toFixed(3)) + unit;
  }
  return fullNumber(value, language);
}

export function SeriesChart({
  data,
  metric,
  language,
  accent = "var(--orange)",
  height = 260,
}: {
  data: SeriesPoint[];
  metric: Metric;
  language: Language;
  accent?: string;
  height?: number;
}) {
  const gradientId = useId().replaceAll(":", "");
  const width = useWidth();
  if (data.length === 0) {
    return (
      <div className="chart-empty" style={{ height }} ref={width.ref}>
        <span>{language === "zh" ? "暂无数据" : "No data yet"}</span>
      </div>
    );
  }
  const padding = { left: 72, right: 20, top: 20, bottom: 36 };
  // ISO dates at UTC midnight keep calendar days equally spaced across DST.
  const start = Date.parse(data[0].date);
  const last = (Date.parse(data[data.length - 1].date) - start) / dayMs;
  const days = Array<SeriesPoint | undefined>(last + 1).fill(undefined);
  for (const point of data) days[(Date.parse(point.date) - start) / dayMs] = point;
  const max = Math.max(1, ...data.map((point) => point[metric]));
  const [scale, unit] = axisUnit(metric, max);
  const x = scaleLinear().domain([0, last]).range([padding.left, width.value - padding.right]);
  const y = scaleLinear()
    .domain([0, (max / scale) * 1.15])
    .nice()
    .range([height - padding.bottom, padding.top]);
  const atY = (point: SeriesPoint | undefined) => y(point![metric] / scale);
  const linePath = line<SeriesPoint | undefined>()
    .defined(Boolean)
    .x((_, index) => x(index))
    .y(atY)
    .curve(curveMonotoneX)(days);
  const areaPath = area<SeriesPoint | undefined>()
    .defined(Boolean)
    .x((_, index) => x(index))
    .y0(height - padding.bottom)
    .y1(atY)
    .curve(curveMonotoneX)(days);
  const ticks = y.ticks(4).filter((tick) => scale > 1 || Number.isInteger(tick));
  const intervals = Math.min(last, Math.max(1, Math.floor((width.value - padding.left - padding.right) / 95)));
  const labels = Array.from({ length: intervals + 1 }, (_, i) => Math.round(i * last / (intervals || 1)));
  const t = dictionary(language).trends;
  const name = { distance_px: t.distance, key_presses: t.keystrokes, clicks: t.clicks, active_seconds: t.active }[metric];

  return (
    <div className="series-chart-frame" ref={width.ref} style={{ height }}>
      <svg
        className="series-chart"
        width={width.value}
        height={height}
        viewBox={`0 0 ${width.value} ${height}`}
        role="img"
        aria-label={`${name} · ${data[0].date} — ${data.at(-1)?.date}`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accent} stopOpacity="0.32" />
            <stop offset="100%" stopColor={accent} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={padding.left}
              x2={width.value - padding.right}
              y1={y(tick)}
              y2={y(tick)}
              className="chart-grid"
            />
            <text x={padding.left - 10} y={y(tick) + 4} className="chart-axis" textAnchor="end">
              {unit ? tick + unit : compactNumber(tick, language)}
            </text>
          </g>
        ))}
        {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            stroke={accent}
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {days.map((point, index) => {
          if (!point || (days.length > 40 && (days[index - 1] || days[index + 1]))) return null;
          return (
            <circle key={point.date} cx={x(index)} cy={atY(point)} r={3.5}
              fill="var(--paper)" stroke={accent} strokeWidth="2.5" />
          );
        })}
        {labels.map((index) => (
          <text key={index} x={x(index)} y={height - 10}
            textAnchor={!last ? "middle" : index === 0 ? "start" : index === last ? "end" : "middle"}
            className="chart-axis"
          >
            {formatDate(new Date(start + index * dayMs).toISOString().slice(0, 10), language)}
          </text>
        ))}
        <ChartCursor key={start} days={days} start={start} x={x} atY={atY} metric={metric}
          language={language} accent={accent} top={padding.top} bottom={height - padding.bottom} />
      </svg>
    </div>
  );
}

// Keep pointer updates local so a long series does not rebuild both paths on every move.
function ChartCursor({ days, start, x, atY, metric, language, accent, top, bottom }: {
  days: (SeriesPoint | undefined)[];
  start: number;
  x: ScaleLinear<number, number>;
  atY: (point: SeriesPoint) => number;
  metric: Metric;
  language: Language;
  accent: string;
  top: number;
  bottom: number;
}) {
  const [index, setIndex] = useState<number | null>(null);
  const [left, right] = x.range();
  const point = index === null ? undefined : days[index];
  const date = new Date(start + (index ?? 0) * dayMs).toISOString().slice(0, 10);
  const value = point ? detail(point, metric, language) : language === "zh" ? "无记录" : "No record";
  return (
    <g>
      <rect x={left} y={top} width={right - left} height={bottom - top} fill="transparent"
        tabIndex={0}
        onMouseMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          if (!bounds.width) return;
          const fraction = (event.clientX - bounds.left) / bounds.width;
          setIndex(Math.round(Math.min(1, Math.max(0, fraction)) * (days.length - 1)));
        }}
        onMouseLeave={() => setIndex(null)}
        onFocus={() => setIndex((current) => current ?? 0)}
        onBlur={() => setIndex(null)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setIndex(null);
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const next = (index ?? 0) + (event.key === "ArrowLeft" ? -1 : 1);
          setIndex(Math.min(days.length - 1, Math.max(0, next)));
        }}
      />
      {index !== null && index < days.length && (
        <g pointerEvents="none">
          <line x1={x(index)} x2={x(index)} y1={top} y2={bottom} stroke={accent} strokeDasharray="3 3" />
          {point && <circle cx={x(index)} cy={atY(point)} r={4} fill={accent} />}
          <g transform={`translate(${Math.min(right - 188, Math.max(0, x(index) - 94))},${point && atY(point) < top + 36 ? bottom - 32 : top})`}>
            <rect width={188} height={30} rx={6} fill="var(--paper)" stroke="var(--line-strong)" />
            <text x={94} y={19} textAnchor="middle" className="chart-axis">{date} · {value}</text>
          </g>
        </g>
      )}
    </g>
  );
}

/** Tracks an element's width so charts draw at 1:1 and text keeps its CSS size. */
function useWidth(fallback = 800) {
  const ref = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const update = () => {
      const next = Math.round(element.clientWidth);
      if (next > 0) {
        setValue(next);
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, value };
}

export function ActivityBand({
  data,
  language,
}: {
  data: HourlyPoint[];
  language: Language;
}) {
  const max = Math.max(1, ...data.map((point) => point.active_seconds));
  return (
    <div className="activity-band" role="img" aria-label={language === "zh" ? "每小时活跃时长" : "Active time by hour"}>
      <div className="activity-bars">
        {data.map((point) => {
          const intensity = point.active_seconds / max;
          return (
            <div className="activity-slot" key={point.hour}>
              <div
                className="activity-bar"
                style={{
                  "--intensity": intensity,
                  animationDelay: `${point.hour * 18}ms`,
                } as React.CSSProperties}
                title={`${point.hour}:00 · ${formatDuration(point.active_seconds, language)}`}
              />
            </div>
          );
        })}
      </div>
      <div className="activity-hours" aria-hidden="true">
        {data.map((point) => (
          <span className="activity-hour" key={point.hour}>
            {point.hour % 3 === 0 ? `${point.hour}`.padStart(2, "0") : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ButtonDonut({
  items,
  language,
}: {
  items: Array<{ label: string; value: number; color: string }>;
  language: Language;
}) {
  const total = donutTotal(items);
  const denominator = Math.max(1, total);
  let offset = 0;
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="button-donut">
      <svg viewBox="0 0 150 150" role="img" aria-label="Pointer button distribution">
        <circle cx="75" cy="75" r={radius} fill="none" stroke="var(--line)" strokeWidth="15" />
        {items.map((item) => {
          const length = (item.value / denominator) * circumference;
          const segment = (
            <circle
              key={item.label}
              cx="75"
              cy="75"
              r={radius}
              fill="none"
              stroke={item.color}
              strokeWidth="15"
              strokeDasharray={`${length} ${circumference - length}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 75 75)"
            />
          );
          offset += length;
          return segment;
        })}
      </svg>
      <div>
        <strong>{compactNumber(total, language)}</strong>
        <span>{language === "zh" ? "总点击" : "total clicks"}</span>
      </div>
    </div>
  );
}

export function donutTotal(items: Array<{ value: number }>): number {
  return items.reduce((sum, item) => sum + item.value, 0);
}
