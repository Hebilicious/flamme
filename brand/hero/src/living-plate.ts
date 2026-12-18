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

type GpuLifecycle = 'loading' | 'live' | 'disposed';

const focusX = 0.5;
const fullRect = [0, 1] as const;
const phoneRect = [phoneCrop.x / art.width, phoneCrop.width / art.width] as const;

/**
 * Mounts Flamme's hybrid hero:
 * 1. Immediate still `<picture>` + multi-plane CSS parallax for native RGBA `z-mid`/`z-near` layers.
 * 2. Progressive hardware-GPU `LivingPlate` WebGPU/WebGL2 shader for depth parallax and solar radiance.
 * 3. Zero GPU downloads or motion under `prefers-reduced-motion: reduce` (or `?reducedMotion=1`),
 *    and immediate teardown if reduced motion is enabled while mounted.
 */
export const mountPlate = (root: HTMLElement, signal: AbortSignal, assets: PlateAssets): void => {
  const canvas = root.querySelector('canvas');
  const still = root.querySelector('img');
  const phoneSource = root.querySelector<HTMLSourceElement>('source[data-phone]');
  if (canvas === null || still === null || phoneSource === null) return;

  const midPlane = root.querySelector<HTMLElement>("[data-plane='mid']");
  const nearPlane = root.querySelector<HTMLElement>("[data-plane='near']");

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
  if (reducedMotionQuery.matches || forcedReducedMotion) {
    canvas.remove();
    return;
  }

  const motionAbort = new AbortController();
  const gpuAbort = new AbortController();
  let gpuState: GpuLifecycle = 'loading';
  let activePlate: PlateHandle | undefined;
  let visible = true;
  let pointerRaf = 0;

  const isActive = () => visible && document.visibilityState === 'visible';

  const teardownGpu = () => {
    if (gpuState === 'disposed') return;
    gpuState = 'disposed';
    gpuAbort.abort();
    activePlate?.dispose();
    activePlate = undefined;
    canvas.remove();
    root.classList.remove('is-live');
    delete root.dataset['gpu'];
  };

  const teardownMotion = () => {
    cancelAnimationFrame(pointerRaf);
    pointerRaf = 0;
    motionAbort.abort();
    if (midPlane !== null) midPlane.style.removeProperty('transform');
    if (nearPlane !== null) nearPlane.style.removeProperty('transform');
    teardownGpu();
  };

  signal.addEventListener('abort', teardownMotion, { once: true });
  reducedMotionQuery.addEventListener(
    'change',
    (event) => {
      if (event.matches) teardownMotion();
    },
    { signal: motionAbort.signal },
  );

  const syncActivity = () => {
    if (!isActive()) {
      cancelAnimationFrame(pointerRaf);
      pointerRaf = 0;
      activePlate?.stop();
      return;
    }
    if (gpuState === 'live') activePlate?.start();
  };

  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false;
    syncActivity();
  });
  visibility.observe(root);
  motionAbort.signal.addEventListener('abort', () => visibility.disconnect(), { once: true });
  document.addEventListener('visibilitychange', syncActivity, { signal: motionAbort.signal });

  if (window.matchMedia('(pointer: fine)').matches && (nearPlane !== null || midPlane !== null)) {
    const target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };
    const step = () => {
      if (motionAbort.signal.aborted || !isActive()) {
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
      if (Math.abs(target.x - current.x) > 0.002 || Math.abs(target.y - current.y) > 0.002) {
        pointerRaf = requestAnimationFrame(step);
      } else {
        pointerRaf = 0;
      }
    };
    window.addEventListener(
      'pointermove',
      (event) => {
        target.x = (event.clientX / window.innerWidth) * 2 - 1;
        target.y = (event.clientY / window.innerHeight) * 2 - 1;
        if (pointerRaf === 0 && isActive()) pointerRaf = requestAnimationFrame(step);
      },
      { passive: true, signal: motionAbort.signal },
    );
  }

  let shown = '';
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

  const bootGpu = async () => {
    try {
      await still.decode().catch(() => undefined);
      if (gpuAbort.signal.aborted || !(await hardwareGpu()) || gpuAbort.signal.aborted) {
        teardownGpu();
        return;
      }
      const { createPlate } = await import('./plate-renderer.ts');
      const plate = await createPlate(canvas, sources(), framing, gpuAbort.signal);
      if (plate === undefined || gpuAbort.signal.aborted) {
        plate?.dispose();
        teardownGpu();
        return;
      }
      activePlate = plate;
      gpuState = 'live';
      root.classList.add('is-live');
      root.dataset['gpu'] = plate.backend;

      let swap: Promise<void> = Promise.resolve();
      const followStillPlate = () => {
        if (gpuState !== 'live') return;
        const source = still.currentSrc;
        const rect = plateRect();
        const previous = swap;
        swap = (async () => {
          await previous;
          if (source === shown || !still.complete || gpuState !== 'live') return;
          shown = source;
          await plate.setPlate(source, rect);
        })().catch(() => {
          teardownGpu();
        });
      };
      still.addEventListener('load', followStillPlate, { signal: gpuAbort.signal });
      document.addEventListener(
        'flamme:surface',
        (event) => {
          if (gpuState === 'live') {
            plate.setActive(event instanceof CustomEvent && typeof event.detail === 'string');
          }
        },
        { signal: gpuAbort.signal },
      );
      followStillPlate();
      syncActivity();
    } catch {
      teardownGpu();
    }
  };
  void bootGpu();
};
