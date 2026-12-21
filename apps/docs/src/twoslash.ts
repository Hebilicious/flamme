/**
 * Lightweight client-side floating tooltip controller for build-time Twoslash
 * hover spans (`<span class="twoslash-hover" data-twoslash-type="...">`).
 *
 * Mounts one shared popover on `document.body` so hover tooltips are never
 * clipped by `.code-block { overflow: hidden }` or scrollable `<pre>` boxes,
 * stay inside viewport bounds on phone widths, and work with mouse hover,
 * keyboard focus (`Tab`), and touch tap.
 */

/** Locates the closest interactive Twoslash hover span for a DOM event target. */
function findHover(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) {
    return null;
  }
  return node.closest<HTMLElement>('.twoslash-hover[data-twoslash-type]');
}

/** Installs delegated Twoslash hover listeners and returns a cleanup callback. */
export function mountTwoslashPopover(): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }

  const popup = document.createElement('div');
  popup.className = 'twoslash-floating-popup';
  popup.setAttribute('role', 'tooltip');
  popup.hidden = true;

  const typeEl = document.createElement('code');
  typeEl.className = 'twoslash-popup-type';
  popup.appendChild(typeEl);

  const docsEl = document.createElement('p');
  docsEl.className = 'twoslash-popup-docs';
  docsEl.hidden = true;
  popup.appendChild(docsEl);

  document.body.appendChild(popup);

  let activeTarget: HTMLElement | null = null;
  let openedAt = 0;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  const clearHide = (): void => {
    if (hideTimer !== undefined) {
      clearTimeout(hideTimer);
      hideTimer = undefined;
    }
  };

  const hide = (): void => {
    clearHide();
    activeTarget = null;
    popup.hidden = true;
  };

  const scheduleHide = (): void => {
    clearHide();
    hideTimer = setTimeout(hide, 120);
  };

  const show = (target: HTMLElement): void => {
    clearHide();
    const typeText = target.dataset['twoslashType'];
    if (typeText === undefined || typeText.length === 0) {
      return;
    }
    activeTarget = target;
    openedAt = Date.now();
    typeEl.textContent = typeText;
    const docsText = target.dataset['twoslashDocs'];
    if (docsText !== undefined && docsText.length > 0) {
      docsEl.textContent = docsText;
      docsEl.hidden = false;
    } else {
      docsEl.textContent = '';
      docsEl.hidden = true;
    }
    popup.hidden = false;

    const rect = target.getBoundingClientRect();
    const popRect = popup.getBoundingClientRect();
    const margin = 10;
    const gap = 8;

    let top = rect.top - popRect.height - gap;
    let placement: 'top' | 'bottom' = 'top';
    if (top < margin) {
      top = rect.bottom + gap;
      placement = 'bottom';
    }
    const maxLeft = Math.max(margin, window.innerWidth - popRect.width - margin);
    const left = Math.min(Math.max(margin, rect.left), maxLeft);

    popup.dataset['placement'] = placement;
    popup.style.top = `${Math.round(top)}px`;
    popup.style.left = `${Math.round(left)}px`;
  };

  const onPointerOver = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      return;
    }
    const hover = findHover(event.target);
    if (hover !== null) {
      show(hover);
    }
  };

  const onPointerOut = (event: PointerEvent): void => {
    if (event.pointerType === 'touch' || activeTarget === null) return;
    const related = event.relatedTarget;
    if (related instanceof Node && (popup.contains(related) || activeTarget.contains(related))) {
      return;
    }
    const nextHover = findHover(related);
    if (nextHover !== null) {
      show(nextHover);
      return;
    }
    scheduleHide();
  };

  const onFocusIn = (event: FocusEvent): void => {
    const hover = findHover(event.target);
    if (hover !== null) {
      show(hover);
    }
  };

  const onFocusOut = (): void => {
    scheduleHide();
  };

  const onClick = (event: MouseEvent): void => {
    const hover = findHover(event.target);
    if (hover !== null) {
      if (activeTarget === hover && !popup.hidden && Date.now() - openedAt > 250) {
        hide();
      } else {
        show(hover);
      }
      return;
    }
    if (event.target instanceof Node && !popup.contains(event.target)) {
      hide();
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      hide();
    }
  };

  const onScroll = (): void => {
    if (activeTarget !== null && !popup.hidden) {
      hide();
    }
  };

  popup.addEventListener('pointerenter', clearHide);
  popup.addEventListener('pointerleave', scheduleHide);
  document.addEventListener('pointerover', onPointerOver);
  document.addEventListener('pointerout', onPointerOut);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('scroll', onScroll, { passive: true });

  return () => {
    clearHide();
    popup.removeEventListener('pointerenter', clearHide);
    popup.removeEventListener('pointerleave', scheduleHide);
    document.removeEventListener('pointerover', onPointerOver);
    document.removeEventListener('pointerout', onPointerOut);
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('focusout', onFocusOut);
    document.removeEventListener('click', onClick);
    document.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('scroll', onScroll);
    popup.remove();
  };
}
