import { useMemo, useState } from "react";
import { Play, Square, Trash2 } from "lucide-react";
import { fullNumber, type Language } from "../lib/format";
import { layoutFit, layouts } from "../lib/layoutFit";
import type { Layout, Simulation, StudyControls } from "../lib/studies";
import type { StatsSnapshot } from "../types";
import { MetricLabel } from "./Primitives";
import "./LayoutFit.css";

type Report = ReturnType<typeof layoutFit>;

const assumptions: Record<Layout, [string, string]> = {
  "104": ["全尺寸，含独立数字区、导航区和 F1–F12。", "Full size with a number pad, navigation cluster and F1–F12."],
  "98": ["保留数字区、方向键、F1–F12 和 Del / PgUp / PgDn。", "Number pad, arrows, F1–F12 and Del / PgUp / PgDn."],
  "87": ["全尺寸去掉数字区，保留完整导航区和 F1–F12。", "Full navigation cluster and F1–F12 without a number pad."],
  "75": ["保留方向键、F1–F12 和 Home / End / Del / PgUp / PgDn。", "Arrows, F1–F12 and Home / End / Del / PgUp / PgDn."],
  "65": ["主键区含 Esc，另有方向键和 End / Del / PgUp / PgDn，无独立反引号键。", "Main keys including Esc, plus arrows and End / Del / PgUp / PgDn. No dedicated backtick."],
  "60": ["仅主键区含 Esc，无独立反引号键、方向键或 F1–F12。", "Main keys including Esc only. No dedicated backtick, arrows or F1–F12."],
};

function coverage({ covered, total }: Report) {
  if (!total) return "—";
  const percent = 100 * covered / total;
  if (percent >= 99.95 && covered < total) return ">99.9%";
  if (percent < 0.05 && covered) return "<0.1%";
  return `${percent.toFixed(1)}%`;
}

function SampleNote({ report, language }: { report: Report; language: Language }) {
  const zh = language === "zh";
  const { total, excluded } = report;
  return (
    <p className="fit-note">
      {total === 0
        ? (zh ? "暂无可评估的按键记录。" : "No recognized key presses yet.")
        : total < 100
          ? (zh ? "可评估按键不足 100 次，样本较少。" : "Small sample of fewer than 100 recognized presses.")
          : (zh ? `可评估 ${fullNumber(total, language)} 次按键。` : `${fullNumber(total, language)} recognized presses.`)}
      {excluded > 0 && (zh
        ? ` 已排除 ${fullNumber(excluded, language)} 次模板外按键。`
        : ` Excluded ${fullNumber(excluded, language)} unmapped presses.`)}
    </p>
  );
}

function MissingKeys({ report, language }: { report: Report; language: Language }) {
  const zh = language === "zh";
  if (!report.total) return null;
  if (!report.missed) return <p>{zh ? "本次样本中的已识别按键均可直按。" : "All recognized presses in this sample have dedicated keys."}</p>;
  return (
    <ul className="fit-keys" aria-label={zh ? "缺少的独立键与次数" : "Missing dedicated keys and press counts"}>
      {report.missing.map(({ key_id, label, count }) => (
        <li key={key_id}><kbd>{label}</kbd> × {fullNumber(count, language)}</li>
      ))}
    </ul>
  );
}

function SimulationPanel({ simulation, selected, language, busy, demo, onAction }: StudyControls & {
  simulation: Simulation | null;
  selected: Layout;
}) {
  const [confirm, setConfirm] = useState(false);
  const zh = language === "zh";
  const disabled = busy || demo;
  const report = simulation && layoutFit(simulation.keys, simulation.layout);
  const time = (iso: string) => new Date(iso).toLocaleString(zh ? "zh-CN" : "en-US", {
    dateStyle: "medium", timeStyle: "medium",
  });
  return (
    <section className="paper-card fit-session">
      <div className="fit-session-head">
        <div>
          <MetricLabel>
            {zh ? "换键盘模拟" : "Layout simulation"} · {simulation?.layout ?? selected}
            {simulation && (simulation.ended_at ? (zh ? " · 已结束" : " · Ended") : (zh ? " · 进行中" : " · Running"))}
          </MetricLabel>
          <p className="fit-note">{zh
            ? "只统计模拟时段内的按键，不受上方日期影响，也不会拦截或改写输入。"
            : "Counts only presses during the session, independent of the dates above. Your input stays unchanged."}</p>
          {demo && <p className="fit-note">{zh ? "演示模式下仅可预览。" : "Read-only in demo mode."}</p>}
        </div>
        <div className="fit-actions">
          {!simulation ? (
            <button className="primary-button" disabled={disabled} onClick={() => onAction({ type: "start", layout: selected })}>
              <Play size={14} />{zh ? "开始模拟" : "Start simulation"}
            </button>
          ) : !simulation.ended_at ? (
            <button className="primary-button" disabled={disabled} onClick={() => onAction({ type: "stop" })}>
              <Square size={14} />{zh ? "结束模拟" : "Stop simulation"}
            </button>
          ) : confirm ? (
            <>
              <span>{zh ? "删除本次模拟结果？" : "Delete these results?"}</span>
              <button className="outline-button" onClick={() => setConfirm(false)}>{zh ? "取消" : "Cancel"}</button>
              <button className="danger-button" disabled={disabled} onClick={() => onAction({ type: "discard" })}>
                {zh ? "确认删除" : "Confirm deletion"}
              </button>
            </>
          ) : (
            <button className="outline-button" disabled={disabled} onClick={() => setConfirm(true)}>
              <Trash2 size={14} />{zh ? "删除模拟结果" : "Delete simulation"}
            </button>
          )}
        </div>
      </div>
      {simulation && report && (
        <div className="fit-results">
          <p className="eyebrow">{time(simulation.started_at)} — {simulation.ended_at ? time(simulation.ended_at) : (zh ? "现在" : "Now")}</p>
          <SampleNote report={report} language={language} />
          {report.total > 0 && (
            <strong>{zh ? "可直按" : "Direct"} {coverage(report)} · {fullNumber(report.covered, language)} / {fullNumber(report.total, language)}
              {" · "}{zh ? "需替代操作" : "Alternative needed"} {fullNumber(report.missed, language)}</strong>
          )}
          <MissingKeys report={report} language={language} />
          {simulation.ended_at && <p className="fit-note">{zh ? "删除本次结果后可开始新模拟。" : "Delete these results to start another simulation."}</p>}
        </div>
      )}
    </section>
  );
}

export function LayoutFit({ stats, simulation, ...controls }: StudyControls & {
  stats: StatsSnapshot;
  simulation: Simulation | null;
}) {
  const { language } = controls;
  const zh = language === "zh";
  const [choice, setChoice] = useState<Layout | null>(null);
  const selected = choice ?? simulation?.layout ?? "75";
  const reports = useMemo(() => layouts.map(layout => layoutFit(stats.keys, layout)), [stats.keys]);
  const current = reports.find(report => report.layout === selected)!;
  return (
    <div className="layout-fit">
      <div className="fit-grid">
        <section className="paper-card">
          <MetricLabel>{zh ? "直按覆盖率" : "Direct key coverage"}</MetricLabel>
          <SampleNote report={current} language={language} />
          <div className="fit-row fit-column-head" aria-hidden="true">
            <span>{zh ? "配列" : "Layout"}</span><span />
            <span>{zh ? "占比" : "Share"}</span><span>{zh ? "直按次数" : "Direct presses"}</span>
          </div>
          {reports.map(report => (
            <button
              key={report.layout}
              className="fit-row"
              aria-pressed={selected === report.layout}
              aria-label={`${report.layout} · ${zh ? "直按覆盖率" : "Direct coverage"} ${coverage(report)} · ${report.covered} ${zh ? "次" : "presses"}`}
              onClick={() => setChoice(report.layout)}
            >
              <strong>{report.layout}</strong>
              <span className="fit-track" aria-hidden="true">
                <span style={{ width: report.total ? `${100 * report.covered / report.total}%` : "0%" }} />
              </span>
              <span>{coverage(report)}</span>
              <span>{report.total ? fullNumber(report.covered, language) : "—"}</span>
            </button>
          ))}
        </section>
        <section className="ink-card fit-detail">
          <MetricLabel>{selected} · {zh ? "需替代操作" : "Presses needing an alternative"}</MetricLabel>
          <div className="fit-count">{current.total ? fullNumber(current.missed, language) : "—"}</div>
          <MissingKeys report={current} language={language} />
          <div className="fit-assumption">
            <strong>{zh ? "示例模板假设" : "Sample layout assumptions"}</strong>
            <p>{assumptions[selected][zh ? 0 : 1]}</p>
            <p>{zh
              ? "按已识别的按键次数计算，仅计独立键。实际键位、Fn 层和改键因型号而异。"
              : "Based on recognized presses with dedicated keys. Physical layouts, Fn layers and remaps vary by model."}</p>
          </div>
        </section>
      </div>
      <SimulationPanel key={simulation?.started_at} simulation={simulation} selected={selected} {...controls} />
    </div>
  );
}
