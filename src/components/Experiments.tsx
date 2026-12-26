import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { todayIso } from "../lib/format";
import type { Experiment, Goal, Sample, StudyControls } from "../lib/studies";
import { EmptyState, Segmented } from "./Primitives";
import "./Experiments.css";

const goals = {
  mouse: { zh: "减少每千次击键的点击次数", en: "Fewer clicks per 1,000 keystrokes" },
  travel: { zh: "减少每千次击键的指针移动距离", en: "Less pointer travel per 1,000 keystrokes" },
  shortcuts: { zh: "增加快捷键占比", en: "Higher shortcut share" },
  navigation: { zh: "减少方向键占比", en: "Lower arrow key share" },
};

function metric(goal: Goal, sample: Sample) {
  if (!sample.recorded_days || !sample.key_presses) return null;
  const { key_presses: keys } = sample;
  switch (goal) {
    case "mouse": return sample.clicks / keys * 1000;
    case "travel": return sample.distance_px / keys * 1000;
    case "shortcuts": return sample.shortcut_presses / keys * 100;
    case "navigation": return sample.arrows / keys * 100;
  }
}

function Comparison({ experiment, language }: {
  experiment: Experiment;
  language: StudyControls["language"];
}) {
  const { goal, before, after, complete, days } = experiment;
  const zh = language === "zh";
  const isShare = goal === "shortcuts" || goal === "navigation";
  const unit = isShare ? "%" : goal === "travel" ? " px" : zh ? " 次" : " clicks";
  const first = metric(goal, before);
  const second = metric(goal, after);
  const difference = first === null || second === null ? null : second - first;
  // Treat ISO dates as calendar labels so DST cannot add or remove a day.
  const elapsed = 1 + (Date.parse(after.end) - Date.parse(after.start)) / 86_400_000;
  const samples = [before, after];
  const missing = samples.some(sample => sample.recorded_days < elapsed);
  const noKeys = samples.some(sample => sample.recorded_days && !sample.key_presses);

  function display(value: number | null, delta = false) {
    if (value === null) return "—";
    const suffix = delta && isShare ? (zh ? " 个百分点" : " pp") : unit;
    return (
      <>
        {value.toLocaleString(zh ? "zh-CN" : "en-US", {
          maximumFractionDigits: 2,
          signDisplay: delta ? "exceptZero" : "never",
        })}
        <small>{suffix}</small>
      </>
    );
  }

  return (
    <div className="experiment-comparison">
      <div className="experiment-row">
        <strong>{complete ? (zh ? "已完成" : "Complete") : (zh ? "进行中" : "In progress")}</strong>
        <div className="experiment-progress" aria-hidden="true">
          {Array.from({ length: days }, (_, index) => (
            <span key={index} className={index < elapsed ? "filled" : ""} />
          ))}
        </div>
        <span>{elapsed} / {days} {zh ? "天" : "days"}</span>
      </div>
      <div className="experiment-metrics">
        {samples.map((sample, index) => (
          <div key={sample.start}>
            <span>{index ? (zh ? "实验期间" : "During") : (zh ? "实验前" : "Before")}</span>
            <strong>{display(index ? second : first)}</strong>
            <span>{sample.start} – {sample.end}</span>
            <span>{zh ? `有记录 ${sample.recorded_days} 天` : `Days recorded · ${sample.recorded_days}`}</span>
          </div>
        ))}
        <div>
          <span>{zh ? "变化" : "Change"}</span>
          <strong>{display(difference, true)}</strong>
          <span>{zh ? "实验期间 − 实验前" : "During − Before"}</span>
        </div>
      </div>
      <div className="experiment-notes">
        {goal === "shortcuts" && <p>{zh ? "旧版可能把 Shift 输入字母等计入快捷键，跨版本对比时请留意。" : "Older versions could count Shift typing as shortcuts. This can affect comparisons across versions."}</p>}
        {!complete && <p>{zh ? "今天尚未结束，数据仍会变化。" : "Today is still in progress. Values may change."}</p>}
        {missing && <p>{zh ? "部分日期没有记录，仅统计有记录的日期。" : "Some dates have no data. Only recorded days count toward the values."}</p>}
        {noKeys && <p>{zh ? "有时段未记录击键，无法计算该时段的指标和变化。" : "A period has no keystrokes, so its value and the change are unavailable."}</p>}
        <p>{zh ? "按两段等长日历区间的总量分别计算。变化仅反映操作习惯，不能说明原因或效率。" : "Each value uses totals over an equal number of calendar days. Changes alone cannot establish cause or efficiency."}</p>
      </div>
    </div>
  );
}

function ExperimentForm({ busy, onAction, language, onClose }: StudyControls & {
  onClose?: () => void;
}) {
  const zh = language === "zh";
  const [goal, setGoal] = useState<Goal>("mouse");
  const [start, setStart] = useState(todayIso);
  const [days, setDays] = useState("7");
  const earliest = new Date();
  earliest.setDate(earliest.getDate() - 365);

  return (
    <form className="experiment-form" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      if (await onAction({ type: "create", goal, start, days: Number(days) })) onClose?.();
    }}>
      <label>
        {zh ? "实验目标" : "Goal"}
        <select value={goal} onChange={event => setGoal(event.target.value as Goal)}>
          {Object.entries(goals).map(([id, name]) => (
            <option key={id} value={id}>{name[language]}</option>
          ))}
        </select>
      </label>
      <label>
        {zh ? "开始日期" : "Start date"}
        <input type="date" required min={todayIso(earliest)} max={todayIso()} value={start}
          onChange={event => setStart(event.target.value)} />
      </label>
      <div>
        {zh ? "实验周期" : "Duration"}
        <Segmented value={days} onChange={setDays} label={zh ? "实验周期" : "Duration"}
          options={["7", "14", "28"].map(value => ({ value, label: value + (zh ? " 天" : "d") }))} />
      </div>
      <div className="experiment-row">
        <span>{zh ? "从本地开始日零点算起，可回溯 365 天。实验不受全局日期筛选影响。" : "Starts at local midnight, up to 365 days ago. Global date filters do not apply."}</span>
        <button type="submit" className="primary-button" disabled={busy}>{zh ? "创建实验" : "Create experiment"}</button>
      </div>
    </form>
  );
}

export function Experiments({ experiments, ...controls }: StudyControls & { experiments: Experiment[] }) {
  const { language, busy, demo, onAction } = controls;
  const zh = language === "zh";
  const [selected, setSelected] = useState<number>();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<number>();
  const active = experiments.find(item => item.id === selected) ?? experiments[0];
  const confirming = active && deleting === active.id;

  return (
    <section className="experiments">
      {active && (
        <div className="experiment-row">
          <select aria-label={zh ? "查看实验" : "View experiment"} value={active.id}
            onChange={event => {
              setSelected(Number(event.target.value));
              setDeleting(undefined);
            }}>
            {experiments.map(item => (
              <option key={item.id} value={item.id}>
                {goals[item.goal][language]} · {item.after.start} · {item.days}{zh ? " 天" : "d"} · #{item.id}
              </option>
            ))}
          </select>
          {!demo && (
            <button className="outline-button" disabled={busy} onClick={() => {
              setCreating(!creating);
              setDeleting(undefined);
            }}>
              {!creating && <Plus size={14} />}
              {creating ? (zh ? "取消" : "Cancel") : (zh ? "新建实验" : "New experiment")}
            </button>
          )}
        </div>
      )}
      {!demo && (creating || !active) && (
        <ExperimentForm {...controls} onClose={() => {
          setCreating(false);
          setSelected(undefined);
        }} />
      )}
      {active && <Comparison experiment={active} language={language} />}
      {demo && !active && <EmptyState title={zh ? "暂无实验" : "No experiments"}
        body={zh ? "演示模式仅供查看。" : "Demo mode is read-only."} />}
      {!demo && active && !creating && (
        <div className="experiment-row experiment-delete">
          {confirming ? (
            <>
              <span>{zh ? "仅删除此实验，保留原始统计数据。" : "Only this experiment will be deleted. Input statistics are kept."}</span>
              <button className="outline-button" disabled={busy} onClick={() => setDeleting(undefined)}>
                {zh ? "取消" : "Cancel"}
              </button>
              <button className="danger-button" disabled={busy} onClick={async () => {
                if (await onAction({ type: "delete", id: active.id })) setDeleting(undefined);
              }}>{zh ? "确认删除" : "Confirm deletion"}</button>
            </>
          ) : (
            <button className="text-button" disabled={busy} onClick={() => setDeleting(active.id)}>
              <Trash2 size={14} />{zh ? "删除实验" : "Delete experiment"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
