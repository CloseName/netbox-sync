import type { MouseEvent } from 'react';

/** Delegate non-interactive space (including the chevron) to the row's real link. */
export function openRow(event: MouseEvent<HTMLTableSectionElement>) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const target = event.target;
  if (
    !(target instanceof Element) ||
    target.closest('a,button,input,label,select,summary,details') ||
    window.getSelection()?.toString()
  )
    return;
  target.closest('tr')?.querySelector<HTMLAnchorElement>('a[href]')?.click();
}
