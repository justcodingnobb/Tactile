import { invoke } from "@tauri-apps/api/core";
import { Coffee } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Language } from "../lib/format";
import "../styles.css";
import "./BreakReminder.css";

export function BreakReminder({ language }: { language: Language }) {
  const zh = language === "zh";
  const pending = useRef(false);
  const [failed, setFailed] = useState(false);
  const respond = useCallback(async (snooze: boolean) => {
    if (pending.current) return;
    pending.current = true;
    try {
      await invoke("respond_break", { snooze });
    } catch {
      pending.current = false;
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") void respond(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [respond]);

  return (
    <main className="break-reminder">
      <h1><Coffee size={24} aria-hidden />{zh ? "休息一下吧" : "Time for a break"}</h1>
      {failed ? (
        <p role="alert">{zh ? "操作失败，请重试。" : "Couldn’t save your choice. Try again."}</p>
      ) : (
        <p>{zh ? "松开双手，放松肩膀，看看远处。" : "Relax your hands and shoulders. Look into the distance."}</p>
      )}
      <div>
        <button type="button" className="outline-button" onClick={() => void respond(false)}>
          {zh ? "本轮跳过" : "Skip this break"}
        </button>
        <button type="button" className="primary-button" onClick={() => void respond(true)}>
          {zh ? "5 分钟后提醒" : "Remind me in 5 min"}
        </button>
      </div>
    </main>
  );
}
