import type { Language } from "../lib/format";
import type { BreakSettings } from "../types";
import { MetricLabel, Segmented, Toggle } from "./Primitives";
import "./BreakPreferences.css";

export function BreakPreferences({
  value = { enabled: false, minutes: 45, idle_minutes: 5 },
  demo,
  language,
  onChange,
}: {
  value?: BreakSettings;
  demo: boolean;
  language: Language;
  onChange: (next: BreakSettings) => void;
}) {
  const zh = language === "zh";
  const label = zh ? "启用休息提醒" : "Enable break reminders";
  const intervals = [
    { key: "minutes", title: zh ? "连续使用（分钟）" : "Active time (min)", options: [25, 45, 60] },
    { key: "idle_minutes", title: zh ? "空闲重置（分钟）" : "Idle reset (min)", options: [3, 5, 10] },
  ] as const;

  return (
    <section className="setting-block paper-card">
      <MetricLabel>{zh ? "休息提醒" : "Break reminders"}</MetricLabel>
      <p className="setting-copy">
        {zh
          ? "连续使用键鼠达到设定时长后，等你自然停下 10 秒再提醒。空闲达到重置时长后，下一次输入重新计时。"
          : "After the selected time using your keyboard or mouse, reminders wait for a 10-second pause. A longer idle period resets the timer."}
      </p>
      <fieldset className="break-preferences" disabled={demo}>
        <label className="setting-row">
          <span>{label}</span>
          <Toggle label={label} checked={value.enabled} onChange={(enabled) => onChange({ ...value, enabled })} />
        </label>
        {intervals.map(({ key, title, options }) => (
          <div className="setting-row" key={key}>
            <span>{title}</span>
            <Segmented
              label={title}
              value={String(value[key])}
              options={options.map((minutes) => ({ value: String(minutes), label: String(minutes) }))}
              onChange={(minutes) => onChange({ ...value, [key]: Number(minutes) })}
            />
          </div>
        ))}
      </fieldset>
      {demo && <p className="fine-print">{zh ? "演示模式下暂停提醒。" : "Reminders are paused in demo mode."}</p>}
    </section>
  );
}
