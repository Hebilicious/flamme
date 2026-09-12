/**
 * The browser behaviour the built pages need, and nothing more.
 *
 * Everything here is progressive enhancement over HTML the build already produced: the code
 * blocks carry their highlighted tokens, every copy button is in the markup, the syntax switch
 * has its first variant visible, and the theme is applied by VitePress's appearance switch. This
 * module wires the two things that come from markdown-rendered HTML rather than a component: the
 * copy buttons and the syntax switch's tab strip.
 *
 * Both are delegated from `document` and installed once per page load. A per-element binding
 * would have to be redone on every client-side navigation and would leak the previous page's
 * listeners; the delegated form survives VitePress swapping the content in place.
 */

import { onSwitchKeydown, selectStyle, tabFromEvent } from './switch';

/** Copy text with the async clipboard API, falling back to `execCommand` on plain HTTP. */
function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    document.body.appendChild(area);
    area.select();
    try {
      if (document.execCommand('copy')) resolve();
      else reject(new Error('copy was refused'));
    } catch (error) {
      reject(error);
    } finally {
      document.body.removeChild(area);
    }
  });
}

function onCopyClick(button: HTMLElement): void {
  const label = button.querySelector('.code-copy-text');
  copyText(button.getAttribute('data-copy') ?? '').then(
    () => {
      button.classList.add('is-copied');
      if (label instanceof HTMLElement) label.textContent = 'Copied';
      window.setTimeout(() => {
        button.classList.remove('is-copied');
        if (label instanceof HTMLElement) label.textContent = 'Copy';
      }, 1400);
    },
    () => {
      if (label instanceof HTMLElement) label.textContent = 'Press Ctrl+C';
    },
  );
}

/** One delegated listener for the whole site, installed once per page load. */
export function enhanceSite(): void {
  if (window.__flammeSiteEnhanced === true) return;
  window.__flammeSiteEnhanced = true;

  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const copy = target.closest('.code-copy');
    if (copy instanceof HTMLElement) {
      onCopyClick(copy);
      return;
    }

    const tab = tabFromEvent(event);
    if (tab !== undefined) selectStyle(tab);
  });

  document.addEventListener('keydown', onSwitchKeydown);
}

declare global {
  interface Window {
    /** Set once so a hot reload does not stack a second pair of delegated listeners. */
    __flammeSiteEnhanced?: boolean;
  }
}
