import { AGENT_PROMPT } from './agent-prompt.js';
import { currentPm } from './pm-switch.js';

function extractCodeText(code: Element): string {
  if (!code.querySelector('.twoslash-query-line')) {
    return code.textContent ?? '';
  }
  const clone = code.cloneNode(true);
  if (!(clone instanceof Element)) {
    return code.textContent ?? '';
  }
  for (const callout of clone.querySelectorAll('.twoslash-query-line')) {
    const prev = callout.previousSibling;
    if (prev !== null && prev.nodeType === Node.TEXT_NODE && prev.textContent?.endsWith('\n')) {
      prev.textContent = prev.textContent.slice(0, -1);
    }
    callout.remove();
  }
  return clone.textContent ?? '';
}

function copyText(button: HTMLButtonElement): string | undefined {
  if (button.hasAttribute('data-agent-prompt')) return AGENT_PROMPT;
  const pmPanel = button
    .closest('.pm-switch')
    ?.querySelector(`.pm-switch-panel[data-pm="${currentPm()}"]`);
  const filesPanel = button.closest('.files-viewer')?.querySelector('.files-panel:not([hidden])');
  const block = pmPanel ?? filesPanel ?? button.closest('.code-block, .source');
  const code = block?.querySelector('pre code');
  return code ? extractCodeText(code) : undefined;
}

export function installCodeCopy(): () => void {
  let reset: (() => void) | undefined;
  async function copy(button: HTMLButtonElement) {
    const text = copyText(button);
    const status = button.querySelector('[role="status"]');
    if (text === undefined || !status) return;
    reset?.();
    const label = status.textContent;
    let timeout: number | undefined;
    const restore = () => {
      window.clearTimeout(timeout);
      button.removeAttribute('data-copied');
      status.textContent = label;
      reset = undefined;
    };
    reset = restore;
    try {
      await navigator.clipboard.writeText(text);
      if (reset !== restore) return;
      button.setAttribute('data-copied', '');
      status.textContent = 'Copied';
    } catch {
      if (reset !== restore) return;
      status.textContent = 'Failed';
    }
    timeout = window.setTimeout(restore, 1800);
  }

  function onClick(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>('button.code-copy-btn');
    if (button) void copy(button);
    else if (event.target.closest('.pm-switch-tab, .style-switch-tab, .files-tab')) reset?.();
  }

  document.addEventListener('click', onClick);
  return () => {
    document.removeEventListener('click', onClick);
    reset?.();
  };
}
