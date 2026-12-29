/**
 * Lightweight client-side floating tooltip controller for build-time Twoslash hover spans
 * (`<span class="twoslash-hover" data-twoslash-type="...">`) and interactive Flamme diagnostic
 * error-code links (`<a class="flm-code-link" data-flm-code="...">`).
 *
 * Mounts shared popovers on `document.body` so hover tooltips are never clipped by
 * `.code-block { overflow: hidden }` or scrollable `<pre>` boxes, stay inside viewport bounds on
 * phone widths, and work with mouse hover, keyboard focus (`Tab`), and touch tap.
 */

type HoverTarget =
  | { readonly kind: 'twoslash'; readonly element: HTMLElement }
  | { readonly kind: 'error'; readonly element: HTMLElement };

/** Locates the closest interactive Twoslash span or FLM error-code link for a DOM event target. */
function findTarget(node: EventTarget | null): HoverTarget | null {
  if (!(node instanceof Element)) {
    return null;
  }
  const errorLink = node.closest<HTMLElement>('.flm-code-link[data-flm-code]');
  if (errorLink !== null) {
    return { kind: 'error', element: errorLink };
  }
  const twoslash = node.closest<HTMLElement>('.twoslash-hover[data-twoslash-type]');
  if (twoslash !== null) {
    return { kind: 'twoslash', element: twoslash };
  }
  return null;
}

/** Looks up pre-highlighted signature HTML from the nearest ancestor `<template class="twoslash-sigs">`. */
function lookupSignatureHtml(target: HTMLElement, sigId: string): string | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(sigId)) {
    return undefined;
  }
  let scope: Element | null = target.parentElement;
  while (scope !== null) {
    for (const child of scope.children) {
      if (child instanceof HTMLTemplateElement && child.classList.contains('twoslash-sigs')) {
        const entry = child.content.querySelector<HTMLElement>(`[data-twoslash-sig="${sigId}"]`);
        if (entry !== null) {
          return entry.innerHTML;
        }
      }
    }
    scope = scope.parentElement;
  }
  return undefined;
}

/** Places a floating popover above or below `anchor`, clamped inside the viewport. */
function positionFloating(popup: HTMLElement, anchor: HTMLElement, gap: number): void {
  const rect = anchor.getBoundingClientRect();
  const popRect = popup.getBoundingClientRect();
  const margin = 12;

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
}

/** Installs delegated Twoslash and FLM error-code hover listeners and returns a cleanup callback. */
export function mountTwoslashPopover(): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }

  const popup = document.createElement('div');
  popup.className = 'twoslash-floating-popup';
  popup.setAttribute('role', 'tooltip');
  popup.hidden = true;

  const typeEl = document.createElement('code');
  typeEl.className = 'twoslash-popup-type highlights';
  popup.appendChild(typeEl);

  const docsEl = document.createElement('p');
  docsEl.className = 'twoslash-popup-docs';
  docsEl.hidden = true;
  popup.appendChild(docsEl);

  const errorCard = document.createElement('div');
  errorCard.className = 'flm-floating-card';
  errorCard.setAttribute('role', 'tooltip');
  errorCard.hidden = true;

  const cardHead = document.createElement('div');
  cardHead.className = 'flm-card-head';

  const cardCode = document.createElement('span');
  cardCode.className = 'flm-card-code';
  cardHead.appendChild(cardCode);

  const cardChannel = document.createElement('span');
  cardChannel.className = 'flm-card-channel';
  cardHead.appendChild(cardChannel);

  const cardGroup = document.createElement('span');
  cardGroup.className = 'flm-card-group';
  cardHead.appendChild(cardGroup);

  errorCard.appendChild(cardHead);

  const cardTitle = document.createElement('p');
  cardTitle.className = 'flm-card-title';
  errorCard.appendChild(cardTitle);

  const cardSummary = document.createElement('p');
  cardSummary.className = 'flm-card-summary';
  errorCard.appendChild(cardSummary);

  const cardFooter = document.createElement('p');
  cardFooter.className = 'flm-card-footer';
  cardFooter.textContent = 'Click to open full diagnostic reference →';
  errorCard.appendChild(cardFooter);

  document.body.appendChild(popup);
  document.body.appendChild(errorCard);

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
    errorCard.hidden = true;
  };

  const scheduleHide = (): void => {
    clearHide();
    hideTimer = setTimeout(hide, 120);
  };

  const showTwoslash = (target: HTMLElement): void => {
    clearHide();
    errorCard.hidden = true;
    const typeText = target.dataset['twoslashType'];
    if (typeText === undefined || typeText.length === 0) {
      return;
    }
    activeTarget = target;
    openedAt = Date.now();
    const sigId = target.dataset['twoslashSig'];
    const highlightedHtml = sigId === undefined ? undefined : lookupSignatureHtml(target, sigId);
    if (highlightedHtml !== undefined) {
      typeEl.innerHTML = highlightedHtml;
    } else {
      typeEl.textContent = typeText;
    }
    const docsText = target.dataset['twoslashDocs'];
    if (docsText !== undefined && docsText.length > 0) {
      docsEl.textContent = docsText;
      docsEl.hidden = false;
    } else {
      docsEl.textContent = '';
      docsEl.hidden = true;
    }
    popup.hidden = false;
    positionFloating(popup, target, 8);
  };

  const showErrorCard = (target: HTMLElement): void => {
    clearHide();
    popup.hidden = true;
    const code = target.dataset['flmCode'];
    const title = target.dataset['flmTitle'];
    if (code === undefined || title === undefined) {
      return;
    }
    activeTarget = target;
    openedAt = Date.now();
    const channel = target.dataset['flmChannel'] ?? 'error';
    const label = target.dataset['flmLabel'] ?? 'Error';
    const group = target.dataset['flmGroup'] ?? '';
    const summary = target.dataset['flmSummary'] ?? '';

    errorCard.dataset['channel'] = channel;
    cardCode.textContent = code;
    cardChannel.dataset['channel'] = channel;
    cardChannel.textContent = label;
    cardGroup.textContent = group;
    cardTitle.textContent = title;
    if (summary.length > 0) {
      cardSummary.textContent = summary;
      cardSummary.hidden = false;
    } else {
      cardSummary.textContent = '';
      cardSummary.hidden = true;
    }
    errorCard.hidden = false;
    positionFloating(errorCard, target, 10);
  };

  const show = (found: HoverTarget): void => {
    if (found.kind === 'error') {
      showErrorCard(found.element);
    } else {
      showTwoslash(found.element);
    }
  };

  const onPointerOver = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      return;
    }
    const found = findTarget(event.target);
    if (found !== null) {
      show(found);
    }
  };

  const onPointerOut = (event: PointerEvent): void => {
    if (event.pointerType === 'touch' || activeTarget === null) return;
    const related = event.relatedTarget;
    if (
      related instanceof Node &&
      (popup.contains(related) || errorCard.contains(related) || activeTarget.contains(related))
    ) {
      return;
    }
    const next = findTarget(related);
    if (next !== null) {
      show(next);
      return;
    }
    scheduleHide();
  };

  const onFocusIn = (event: FocusEvent): void => {
    const found = findTarget(event.target);
    if (found !== null) {
      show(found);
    }
  };

  const onFocusOut = (): void => {
    scheduleHide();
  };

  const onClick = (event: MouseEvent): void => {
    const found = findTarget(event.target);
    if (found !== null) {
      if (found.kind === 'error') {
        hide();
        return;
      }
      if (activeTarget === found.element && !popup.hidden && Date.now() - openedAt > 250) {
        hide();
      } else {
        show(found);
      }
      return;
    }
    if (
      event.target instanceof Node &&
      !popup.contains(event.target) &&
      !errorCard.contains(event.target)
    ) {
      hide();
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      hide();
    }
  };

  const onScroll = (): void => {
    if (activeTarget !== null && (!popup.hidden || !errorCard.hidden)) {
      hide();
    }
  };

  popup.addEventListener('pointerenter', clearHide);
  popup.addEventListener('pointerleave', scheduleHide);
  errorCard.addEventListener('pointerenter', clearHide);
  errorCard.addEventListener('pointerleave', scheduleHide);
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
    errorCard.removeEventListener('pointerenter', clearHide);
    errorCard.removeEventListener('pointerleave', scheduleHide);
    document.removeEventListener('pointerover', onPointerOver);
    document.removeEventListener('pointerout', onPointerOut);
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('focusout', onFocusOut);
    document.removeEventListener('click', onClick);
    document.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('scroll', onScroll);
    popup.remove();
    errorCard.remove();
  };
}
