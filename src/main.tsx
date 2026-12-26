import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/noto-sans-sc";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyTheme, resolveLanguage } from "./lib/format";

const root = createRoot(document.getElementById("root")!);
const query = new URLSearchParams(location.search);
const language = query.get("language");
const theme = query.get("theme");
if (
  query.get("break") === "1" &&
  (language === "system" || language === "zh" || language === "en") &&
  (theme === "system" || theme === "light" || theme === "dark")
) {
  const { BreakReminder } = await import("./components/BreakReminder");
  const resolved = resolveLanguage(language);
  document.documentElement.lang = resolved;
  applyTheme(theme);
  root.render(<StrictMode><BreakReminder language={resolved} /></StrictMode>);
} else {
  const { default: App } = await import("./App");
  root.render(<StrictMode><App /></StrictMode>);
}
