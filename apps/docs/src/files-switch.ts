/**
 * Client-side tab switching for build-time `::: files` viewers (`scripts/build-content.ts`).
 *
 * All tabs and panels are emitted in prerendered HTML with the first panel visible so the block
 * reads without JavaScript. A single delegated click and keyboard listener activates tabs per
 * viewer without re-installing across client-side navigations.
 */

function activateFileTab(viewer: Element, index: number, focusTab: boolean): void {
  const tabs = [...viewer.querySelectorAll<HTMLButtonElement>(':scope > .files-header .files-tab')];
  const panels = [...viewer.querySelectorAll<HTMLElement>(':scope > .files-panel')];
  const targetTab = tabs[index];
  if (targetTab === undefined) return;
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
  if (focusTab) {
    targetTab.focus();
  }
}

/** Installs delegated click and keyboard tab-navigation listeners for all `::: files` viewers. */
export function installFilesSwitch(): () => void {
  const onClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const tab = target.closest<HTMLButtonElement>('.files-tab');
    const viewer = tab?.closest('.files-viewer');
    const rawIndex = tab?.dataset['fileIndex'];
    if (!viewer || rawIndex === undefined) return;
    const index = Number(rawIndex);
    if (Number.isInteger(index) && index >= 0) {
      activateFileTab(viewer, index, false);
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const tab = target.closest<HTMLButtonElement>('.files-tab');
    const viewer = tab?.closest('.files-viewer');
    if (!tab || !viewer) return;
    const tabs = [
      ...viewer.querySelectorAll<HTMLButtonElement>(':scope > .files-header .files-tab'),
    ];
    const current = tabs.indexOf(tab);
    if (current === -1 || tabs.length === 0) return;
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    activateFileTab(viewer, next, true);
  };

  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKeyDown);
  return () => {
    document.removeEventListener('click', onClick);
    document.removeEventListener('keydown', onKeyDown);
  };
}
