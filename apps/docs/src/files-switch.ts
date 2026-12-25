/**
 * Client-side tab switching for build-time `::: files` viewers (`scripts/build-content.ts`).
 *
 * All tabs and panels are emitted in prerendered HTML with the first panel visible so the block
 * reads without JavaScript. A single delegated click and keyboard listener activates tabs per
 * viewer without re-installing across client-side navigations.
 */

function activateFileTab(viewer: Element, targetTab: HTMLButtonElement): void {
  const tabs = [...viewer.querySelectorAll<HTMLButtonElement>(':scope > .files-header .files-tab')];
  const index = tabs.indexOf(targetTab);
  if (index === -1) return;
  const panels = [...viewer.querySelectorAll<HTMLElement>(':scope > .files-panel')];
  for (let i = 0; i < tabs.length; i += 1) {
    const tab = tabs[i];
    const active = i === index;
    if (tab !== undefined) {
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    const panel = panels[i];
    if (panel !== undefined) {
      panel.hidden = !active;
    }
  }
  if (typeof targetTab.scrollIntoView === 'function') {
    targetTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function onFilesClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const tab = target.closest<HTMLButtonElement>('.files-tab');
  const viewer = tab?.closest('.files-viewer');
  if (tab && viewer) {
    activateFileTab(viewer, tab);
  }
}

function onFilesKeyDown(event: KeyboardEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const tab = target.closest<HTMLButtonElement>('.files-tab');
  const viewer = tab?.closest('.files-viewer');
  if (!tab || !viewer) return;
  const tabs = [...viewer.querySelectorAll<HTMLButtonElement>(':scope > .files-header .files-tab')];
  const current = tabs.indexOf(tab);
  if (current === -1 || tabs.length === 0) return;
  let next: number | null = null;
  if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
  else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = tabs.length - 1;
  if (next === null) return;
  const nextTab = tabs[next];
  if (nextTab === undefined) return;
  event.preventDefault();
  nextTab.click();
  nextTab.focus();
}

/** Installs delegated click and keyboard tab-navigation listeners for all `::: files` viewers. */
export function installFilesSwitch(): () => void {
  document.addEventListener('click', onFilesClick);
  document.addEventListener('keydown', onFilesKeyDown);
  return () => {
    document.removeEventListener('click', onFilesClick);
    document.removeEventListener('keydown', onFilesKeyDown);
  };
}
