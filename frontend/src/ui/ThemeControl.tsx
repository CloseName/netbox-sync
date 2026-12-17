import { useEffect, useState } from "react";
import { applyTheme, readTheme, themeKey, themePreference } from "./theme";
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
  return (
    <label className="theme-control">
      <span className="theme-label">{language==="ru"?"Тема":"Theme"}</span>
      <svg className="theme-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <circle cx="12" cy="12" r="4"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>
      </svg>
      <select
        title={language==="ru"?"Тема":"Theme"}
        value={preference}
        onChange={(event) => {
          const next = themePreference(event.target.value);
          setPreference(next);
          applyTheme(next);
          try {
            localStorage.setItem(themeKey, next);
          } catch {
            /* Theme still works without persistence. */
          }
        }}
      >
        <option value="light">{language==="ru"?"Светлая":"Light"}</option>
        <option value="dark">{language==="ru"?"Тёмная":"Dark"}</option>
        <option value="system">{language==="ru"?"Системная":"System"}</option>
      </select>
    </label>
  );
}
