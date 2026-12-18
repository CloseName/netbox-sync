import {useLayoutEffect, useRef} from 'react';

// Keep navigation hints in this tab only. Never persist data from the source.
export function useSourcePosition(search: string, ready: boolean) {
  const table = useRef<HTMLDivElement>(null);
  // Use the actual toolbar height, including wrapped labels and status messages.
  // Observe only preceding siblings so a table resize cannot resize itself.
  useLayoutEffect(() => {
    const pane = table.current;
    if (!pane) return;
    const fit = () => {
      const top = pane.getBoundingClientRect().top + window.scrollY;
      pane.style.setProperty('--registry-height', 'max(260px, calc(100dvh - '+Math.ceil(top+24)+'px))');
    };
    const observer = new ResizeObserver(fit);
    for (let el=pane.previousElementSibling; el; el=el.previousElementSibling) observer.observe(el);
    const header = document.querySelector('.app-header');
    if (header) observer.observe(header);
    window.addEventListener('resize',fit);
    fit();
    return () => { observer.disconnect(); window.removeEventListener('resize',fit); };
  });
  const key = 'sources-scroll:' + search;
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
        const target = Array.from(pane.querySelectorAll('tbody th a')).find(a=>a.getAttribute('href')===point.href);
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
