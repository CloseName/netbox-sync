import {useLayoutEffect, useRef} from 'react';

// Keep navigation hints in this tab only. Never persist data from the source.
export function useSourcePosition(search: string, ready: boolean, scope = 'sources') {
  const table = useRef<HTMLDivElement>(null);
  const key = scope + '-scroll:' + search;
  const remember = (href: string) => {
    try {
      sessionStorage.setItem(key, JSON.stringify({
        href, windowTop: window.scrollY, tableTop: table.current?.scrollTop ?? 0
      }));
    } catch { /* Optional browser storage. */ }
  };
  useLayoutEffect(() => {
    if (!ready || !table.current) return;
    const frame = requestAnimationFrame(() => {
      const pane = table.current;
      if (!pane) return;
      try {
        const saved = sessionStorage.getItem(key);
        if (!saved) return;
        sessionStorage.removeItem(key);
        const point = JSON.parse(saved);
        if (typeof point === 'number') { window.scrollTo(0,point); return; }
        const target = Array.from(pane.querySelectorAll('tbody a')).find(a=>a.getAttribute('href')===point.href);
        if (!(target instanceof HTMLElement)) return;
        window.scrollTo(0,point.windowTop);
        pane.scrollTop = point.tableTop;
        target.focus({preventScroll:true});
        target.scrollIntoView({block:'nearest'});
      } catch { /* The list remains usable if storage is disabled. */ }
    });
    return () => cancelAnimationFrame(frame);
  }, [key,ready]);
  return {table,remember};
}
