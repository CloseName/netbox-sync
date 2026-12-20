import { useEffect, useState } from "react";
import { applyTheme, readTheme, themeKey } from "./theme";
export function ThemeControl({language="en"}:{language?:"en"|"ru"}) {
  const [preference, setPreference] = useState(readTheme);
  useEffect(() => {
    applyTheme(preference);
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () => applyTheme(preference);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [preference]);
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === themeKey || event.key === null)
        setPreference(readTheme());
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
  const dark = preference === "dark" || (preference === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const title = language==="ru" ? (dark?"Светлая тема":"Тёмная тема") : (dark?"Light theme":"Dark theme");
  return <button type="button" className="rc-icon switch-theme" title={title} aria-label={title} onClick={()=>{
    const next=dark?"light":"dark";
    setPreference(next);
    applyTheme(next);
    try { localStorage.setItem(themeKey,next); } catch { /* Session only */ }
  }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
   {dark?<><circle cx="12" cy="12" r="4"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/></>:<path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>}
  </svg></button>;
}
