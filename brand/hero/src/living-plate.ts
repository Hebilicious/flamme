import { hardwareGpu } from './gpu/support.ts';
import { art, phoneCrop, phoneMedia } from './plate-crop.ts';
import { framingSpan } from './plate-framing.ts';
import type { PlateFraming } from './plate-framing.ts';
import type { PlateHandle } from './plate-renderer.ts';

/** Progressive texture assets fetched only when a hardware GPU is available and motion is enabled. */
export interface PlateAssets {
  readonly cleanAvif: string;
  readonly cleanWebp: string;
  readonly data: string;
}

type HeroState =
  | { readonly tag: 'reduced'; readonly visible: boolean }
  | {
      readonly tag: 'loading';
      readonly visible: boolean;
      readonly canvas: HTMLCanvasElement;
      readonly abort: AbortController;
    }
  | {
      readonly tag: 'live';
      readonly visible: boolean;
      readonly canvas: HTMLCanvasElement;
      readonly plate: PlateHandle;
      readonly abort: AbortController;
      swap: Promise<void>;
    }
  | { readonly tag: 'still'; readonly visible: boolean }
  | { readonly tag: 'disposed' };

type HeroEvent =
  | { readonly type: 'VISIBILITY'; readonly visible: boolean }
  | { readonly type: 'REDUCED_MOTION'; readonly reduced: boolean }
  | { readonly type: 'POINTER'; readonly x: number; readonly y: number }
  | { readonly type: 'STILL_LOAD' }
  | { readonly type: 'SURFACE'; readonly active: boolean }
  | { readonly type: 'GPU_READY'; readonly plate: PlateHandle; readonly abort: AbortController }
  | { readonly type: 'GPU_FAILED'; readonly abort: AbortController }
  | { readonly type: 'DISPOSE' };

const focusX = 0.5;
const fullRect = [0, 1] as const;
const phoneRect = [phoneCrop.x / art.width, phoneCrop.width / art.width] as const;

/**
 * Mounts Flamme's hybrid hero with a single explicit lifecycle state machine:
 * 1. Immediate still `<picture>` + multi-plane CSS parallax for native RGBA `z-mid`/`z-near` layers.
 * 2. Progressive hardware-GPU `LivingPlate` WebGPU/WebGL2 shader for depth parallax and solar radiance.
 * 3. Zero GPU downloads or motion under `prefers-reduced-motion: reduce` (or `?reducedMotion=1`),
 *    with clean live transitions when reduced motion or viewport visibility changes.
 */
export const mountPlate = (root: HTMLElement, signal: AbortSignal, assets: PlateAssets): void => {
  const initialCanvas = root.querySelector('canvas');
  const still = root.querySelector('img');
  const phoneSource = root.querySelector<HTMLSourceElement>('source[data-phone]');
  if (initialCanvas === null || still === null || phoneSource === null) return;

  const canvasAnchor = initialCanvas.nextSibling;
  const canvasClassName = initialCanvas.className;
  let reusableInitialCanvas: HTMLCanvasElement | null = initialCanvas;
  const midPlane = root.querySelector<HTMLElement>("[data-plane='mid']");
  const nearPlane = root.querySelector<HTMLElement>("[data-plane='near']");
  const finePointer =
    window.matchMedia('(pointer: fine)').matches && (nearPlane !== null || midPlane !== null);

  const phone = window.matchMedia(phoneMedia);
  const framing = (): PlateFraming => ({
    aspect: art.width / art.height,
    focusX,
    targetX: phone.matches ? 0.5 : 0.5,
    zoom: 1,
  });

  const phonePlates = new Set(
    phoneSource.srcset
      .split(',')
      .map((candidate) => new URL(candidate.trim().split(' ')[0] ?? '', document.baseURI).href),
  );
  const plateRect = () => (phonePlates.has(still.currentSrc) ? phoneRect : fullRect);

  let size = { width: 0, height: 0 };
  const place = () => {
    if (size.width === 0 || size.height === 0) return;
    const { span, center } = framingSpan(size.width, size.height, framing());
    const [start, width] = plateRect();
    const spanX = span[0] / width;
    const centerX = (center[0] - start) / width;
    const x = spanX < 1 ? Math.min(1, Math.max(0, (centerX - spanX / 2) / (1 - spanX))) : 0.5;
    const y = span[1] < 1 ? (center[1] - span[1] / 2) / (1 - span[1]) : 0.5;
    root.style.setProperty('--plate-position', `${(x * 100).toFixed(2)}% ${(y * 100).toFixed(2)}%`);
  };

  const resizes = new ResizeObserver(([entry]) => {
    if (entry === undefined) return;
    size = { width: entry.contentRect.width, height: entry.contentRect.height };
    place();
  });
  resizes.observe(root);
  signal.addEventListener('abort', () => resizes.disconnect(), { once: true });
  still.addEventListener('load', place, { signal });

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const forcedReducedMotion =
    new URLSearchParams(window.location.search).get('reducedMotion') === '1';

  const target = { x: 0, y: 0 };
  const current = { x: 0, y: 0 };
  let pointerRaf = 0;
  let shown = '';
  let state: HeroState = { tag: 'reduced', visible: document.visibilityState === 'visible' };

  const stopPointerRaf = () => {
    if (pointerRaf !== 0) {
      cancelAnimationFrame(pointerRaf);
      pointerRaf = 0;
    }
  };

  const clearPlaneTransforms = () => {
    stopPointerRaf();
    target.x = 0;
    target.y = 0;
    current.x = 0;
    current.y = 0;
    if (midPlane !== null) midPlane.style.removeProperty('transform');
    if (nearPlane !== null) nearPlane.style.removeProperty('transform');
  };

  const needsPointerStep = () =>
    Math.abs(target.x - current.x) > 0.002 || Math.abs(target.y - current.y) > 0.002;

  const stepPointer = () => {
    if (state.tag === 'reduced' || state.tag === 'disposed' || !state.visible) {
      pointerRaf = 0;
      return;
    }
    current.x += (target.x - current.x) * 0.07;
    current.y += (target.y - current.y) * 0.07;
    if (midPlane !== null) {
      midPlane.style.transform = `translate3d(${(-current.x * 6).toFixed(2)}px, ${(-current.y * 4).toFixed(2)}px, 0)`;
    }
    if (nearPlane !== null) {
      nearPlane.style.transform = `scale(1.06) translate3d(${(-current.x * 22).toFixed(2)}px, ${(-current.y * 12).toFixed(2)}px, 0)`;
    }
    pointerRaf = needsPointerStep() ? requestAnimationFrame(stepPointer) : 0;
  };

  const syncPointerRaf = () => {
    if (
      finePointer &&
      state.tag !== 'reduced' &&
      state.tag !== 'disposed' &&
      state.visible &&
      needsPointerStep()
    ) {
      if (pointerRaf === 0) pointerRaf = requestAnimationFrame(stepPointer);
    } else {
      stopPointerRaf();
    }
  };

  const clearLiveFlags = () => {
    root.classList.remove('is-live');
    delete root.dataset['gpu'];
  };

  const acquireCanvas = (): HTMLCanvasElement => {
    const next = reusableInitialCanvas ?? document.createElement('canvas');
    reusableInitialCanvas = null;
    if (next !== initialCanvas) {
      next.className = canvasClassName;
      next.setAttribute('aria-hidden', 'true');
    }
    if (!next.isConnected) {
      if (canvasAnchor !== null && canvasAnchor.parentNode === root) {
        root.insertBefore(next, canvasAnchor);
      } else {
        root.append(next);
      }
    }
    return next;
  };

  const sources = () => {
    shown = still.currentSrc;
    const avif = shown.endsWith('.avif');
    return {
      artPad: art.pad,
      plate: shown,
      plateRect: plateRect(),
      clean: avif ? assets.cleanAvif : assets.cleanWebp,
      data: assets.data,
    };
  };

  const startGpuLoad = (visible: boolean): HeroState => {
    const generationCanvas = acquireCanvas();
    const abort = new AbortController();
    const boot = async () => {
      try {
        await still.decode().catch(() => undefined);
        if (abort.signal.aborted || !(await hardwareGpu()) || abort.signal.aborted) {
          dispatch({ type: 'GPU_FAILED', abort });
          return;
        }
        const { createPlate } = await import('./plate-renderer.ts');
        const plate = await createPlate(generationCanvas, sources(), framing, abort.signal);
        if (plate === undefined || abort.signal.aborted) {
          plate?.dispose();
          dispatch({ type: 'GPU_FAILED', abort });
          return;
        }
        dispatch({ type: 'GPU_READY', plate, abort });
      } catch {
        dispatch({ type: 'GPU_FAILED', abort });
      }
    };
    void boot();
    return { tag: 'loading', visible, canvas: generationCanvas, abort };
  };

  const enqueuePlateSwap = () => {
    if (state.tag !== 'live') return;
    const generationAbort = state.abort;
    const generationPlate = state.plate;
    const source = still.currentSrc;
    const rect = plateRect();
    const previous = state.swap;
    state.swap = (async () => {
      await previous;
      if (
        source === shown ||
        !still.complete ||
        state.tag !== 'live' ||
        state.abort !== generationAbort
      ) {
        return;
      }
      shown = source;
      await generationPlate.setPlate(source, rect);
    })().catch(() => {
      dispatch({ type: 'GPU_FAILED', abort: generationAbort });
    });
  };

  const releaseGpu = (currentState: HeroState) => {
    if (currentState.tag === 'loading') {
      currentState.abort.abort();
      currentState.canvas.remove();
      clearLiveFlags();
    } else if (currentState.tag === 'live') {
      currentState.abort.abort();
      currentState.plate.dispose();
      currentState.canvas.remove();
      clearLiveFlags();
    }
  };

  const dispatch = (event: HeroEvent): void => {
    if (state.tag === 'disposed') {
      if (event.type === 'GPU_READY') event.plate.dispose();
      return;
    }

    switch (event.type) {
      case 'DISPOSE': {
        clearPlaneTransforms();
        releaseGpu(state);
        state = { tag: 'disposed' };
        return;
      }
      case 'REDUCED_MOTION': {
        if (event.reduced) {
          if (state.tag === 'reduced') return;
          const visible = state.visible;
          clearPlaneTransforms();
          releaseGpu(state);
          clearLiveFlags();
          state = { tag: 'reduced', visible };
          return;
        }
        if (state.tag !== 'reduced') return;
        state = startGpuLoad(state.visible);
        syncPointerRaf();
        return;
      }
      case 'VISIBILITY': {
        if (state.visible === event.visible) return;
        state = { ...state, visible: event.visible };
        if (state.tag === 'live') {
          if (event.visible) state.plate.start();
          else state.plate.stop();
        }
        syncPointerRaf();
        return;
      }
      case 'POINTER': {
        if (state.tag === 'reduced') return;
        target.x = event.x;
        target.y = event.y;
        syncPointerRaf();
        return;
      }
      case 'GPU_READY': {
        if (state.tag !== 'loading' || state.abort !== event.abort) {
          event.plate.dispose();
          return;
        }
        state = {
          tag: 'live',
          visible: state.visible,
          canvas: state.canvas,
          plate: event.plate,
          abort: event.abort,
          swap: Promise.resolve(),
        };
        root.classList.add('is-live');
        root.dataset['gpu'] = event.plate.backend;
        if (state.visible) event.plate.start();
        enqueuePlateSwap();
        return;
      }
      case 'GPU_FAILED': {
        if ((state.tag === 'loading' || state.tag === 'live') && state.abort === event.abort) {
          const visible = state.visible;
          releaseGpu(state);
          state = { tag: 'still', visible };
        }
        return;
      }
      case 'STILL_LOAD': {
        enqueuePlateSwap();
        return;
      }
      case 'SURFACE': {
        if (state.tag === 'live') state.plate.setActive(event.active);
        return;
      }
    }
  };

  let intersecting = true;
  const emitVisibility = () => {
    dispatch({
      type: 'VISIBILITY',
      visible: intersecting && document.visibilityState === 'visible',
    });
  };

  const visibility = new IntersectionObserver(([entry]) => {
    intersecting = entry?.isIntersecting ?? false;
    emitVisibility();
  });
  visibility.observe(root);
  signal.addEventListener('abort', () => visibility.disconnect(), { once: true });
  document.addEventListener('visibilitychange', emitVisibility, { signal });
  still.addEventListener('load', () => dispatch({ type: 'STILL_LOAD' }), { signal });
  document.addEventListener(
    'flamme:surface',
    (event) =>
      dispatch({
        type: 'SURFACE',
        active: event instanceof CustomEvent && typeof event.detail === 'string',
      }),
    { signal },
  );
  if (finePointer) {
    window.addEventListener(
      'pointermove',
      (event) =>
        dispatch({
          type: 'POINTER',
          x: (event.clientX / window.innerWidth) * 2 - 1,
          y: (event.clientY / window.innerHeight) * 2 - 1,
        }),
      { passive: true, signal },
    );
  }
  reducedMotionQuery.addEventListener(
    'change',
    (event) => dispatch({ type: 'REDUCED_MOTION', reduced: event.matches || forcedReducedMotion }),
    { signal },
  );
  signal.addEventListener('abort', () => dispatch({ type: 'DISPOSE' }), { once: true });

  if (reducedMotionQuery.matches || forcedReducedMotion) {
    reusableInitialCanvas = null;
    initialCanvas.remove();
    clearLiveFlags();
    return;
  }
  state = startGpuLoad(intersecting && document.visibilityState === 'visible');
};
