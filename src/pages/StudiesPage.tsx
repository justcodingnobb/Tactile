import { useCallback, useEffect, useRef, useState } from "react";
import { Experiments } from "../components/Experiments";
import { LayoutFit } from "../components/LayoutFit";
import { SectionHeading, Segmented } from "../components/Primitives";
import { formatDateRange, type Language } from "../lib/format";
import { studyAction } from "../lib/ipc";
import type { Studies, StudyAction } from "../lib/studies";
import type { StatsSnapshot } from "../types";

export function StudiesPage({ stats, language, demo }: {
  stats: StatsSnapshot;
  language: Language;
  demo: boolean;
}) {
  const zh = language === "zh";
  const [tab, setTab] = useState<"layout" | "habits">("layout");
  const [studies, setStudies] = useState<Studies>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const writing = useRef(false);
  const version = useRef(0);
  const onAction = useCallback(async (action: StudyAction) => {
    if (writing.current) return false;
    const request = ++version.current;
    if (action.type !== "read") {
      writing.current = true;
      setBusy(true);
    }
    try {
      const snapshot = await studyAction(action, demo);
      // A slow periodic read must never roll back a more recent mutation.
      if (request !== version.current) return false;
      setStudies(snapshot);
      setFailed(false);
      return true;
    } catch {
      if (request === version.current) setFailed(true);
      return false;
    } finally {
      if (action.type !== "read") {
        writing.current = false;
        setBusy(false);
      }
    }
  }, [demo]);

  useEffect(() => {
    void onAction({ type: "read" });
    return () => { version.current++; };
  }, [onAction]);

  const running = studies?.simulation?.ended_at === null || studies?.experiments.some(x => !x.complete);
  useEffect(() => {
    if (!running || demo) return;
    const refresh = () => {
      if (!document.hidden) void onAction({ type: "read" });
    };
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [onAction, running, demo]);

  const title = zh ? "实验室" : "Lab";
  const { range } = stats;
  const controls = { language, demo, busy, onAction };
  return (
    <div className="page">
      <SectionHeading
        title={title}
        subtitle={tab === "habits"
          ? (zh ? "按实验起始日期对比等长时段，独立于顶部日期。" : "Each experiment compares equal periods based on its own start date.")
          : range ? formatDateRange(range.start_local_day, range.end_local_day, language) : undefined}
        action={<Segmented<"layout" | "habits">
          value={tab}
          options={[
            { value: "layout", label: zh ? "配列适配" : "Keyboard fit" },
            { value: "habits", label: zh ? "习惯实验" : "Habit experiments" },
          ]}
          label={title}
          onChange={setTab}
        />}
      />
      {failed && <div className="paper-card" role="alert">
        {zh ? "实验数据读写失败。" : "Unable to access your studies."}
        <button className="text-button" disabled={busy} onClick={() => onAction({ type: "read" })}>
          {zh ? "重新读取" : "Reload"}
        </button>
      </div>}
      {studies && (tab === "layout"
        ? <LayoutFit {...controls} stats={stats} simulation={studies.simulation} />
        : <Experiments {...controls} experiments={studies.experiments} />)}
    </div>
  );
}
