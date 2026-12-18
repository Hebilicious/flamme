import { createPass, type Pass } from '../../../brand/hero/src/gpu/pass.ts';
import { createWebgl2Pass } from '../../../brand/hero/src/gpu/webgl2-pass.ts';
import { sun } from './sun.js';
import type { ShaderSource } from '../../../brand/hero/src/gpu/shader.ts';

const uniforms = { uSize: 'vec2', uPointer: 'vec2', uTime: 'float', uLight: 'float' } as const;

const prism: ShaderSource = {
  uniforms,
  textures: [{ name: 'uGlass', mipmaps: false }],
  body: `
void main() {
  vec2 uv = vec2(vUv.x,1.0 - vUv.y);
  vec2 delta = (uv - uPointer) * uSize;
  float lens = exp(-dot(delta,delta) / 12800.0);
  float scan = abs(uv.y - fract(uTime * 0.116) * 1.4 + 0.2);
  float beam = exp(-scan * 75.0);
  float entrance = exp(-abs(uTime * 1.3 - uv.y) * 14.0);
  float rim = pow(abs(uv.x * 2.0 - 1.0), 8.0);
  vec2 offset = vec2(1.35 * lens + 1.1 * rim + beam + entrance,0.0) / uSize;
  uv -= delta * lens * 0.055 / uSize;
  vec3 rgb = vec3(texture(uGlass, uv + offset).r, texture(uGlass, uv).g, texture(uGlass, uv - offset).b);
  float glint = exp(-abs(length(delta) - 82.0) * 0.28);
  vec3 shine = vec3(0.43,0.78,1.0) * glint * 0.13 + vec3(1.0,0.67,0.26) * (beam * 0.18 + entrance * 0.48 + lens * 0.07);
  outColor = vec4(rgb + shine * (1.0 - uLight * 0.7), 1.0);
}`,
};

interface Drawable extends HTMLCanvasElement {
  requestPaint(): void;
  getElementImageDefaultSize?: (element: Element) => { width: number; height: number };
  captureElementImage?: (element: Element) => { width: number; height: number; close: () => void };
  updateElementGeometry(element: Element, options: { canvasTransform: DOMMatrix }): void;
}

function drawable(canvas: HTMLCanvasElement): canvas is Drawable {
  return (
    ['requestPaint', 'updateElementGeometry'].every(
      (key) => typeof Reflect.get(canvas, key) === 'function',
    ) &&
    ['getElementImageDefaultSize', 'captureElementImage'].some(
      (key) => typeof Reflect.get(canvas, key) === 'function',
    )
  );
}

function paintSheet(canvas: Drawable, pass: Pass, sheet: Element) {
  const size = canvas.getElementImageDefaultSize?.(sheet) ?? canvas.captureElementImage?.(sheet);
  if (!size) return;
  try {
    pass.setElement('uGlass', sheet, Math.ceil(size.width), Math.ceil(size.height));
    canvas.updateElementGeometry(sheet, { canvasTransform: new DOMMatrix() });
  } finally {
    if ('close' in size && typeof size.close === 'function') size.close();
  }
}

/** One visible figure owns one pass. A late device is released even if its host has gone away. */
export function mountOptics(
  canvas: HTMLCanvasElement,
  glass: boolean,
  owner: AbortController,
  display?: (backend: string, interactive: boolean) => void,
) {
  const { signal } = owner;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (glass && (!drawable(canvas) || motion.matches)) return;
  const pointer: [number, number] = glass ? [-1, -1] : [0, 0];
  let yaw = 0;
  let pitch = 0;
  let orbit = 0;
  let drag: { id: number; x: number; yaw: number } | undefined;
  let still = false;
  let intersecting = false;
  let frame = 0;
  let started = 0;
  let last = 0;
  let pass: Pass | undefined;
  let loading = false;
  let uploaded = !glass;
  const active = () => intersecting && !document.hidden && !signal.aborted;
  const fail = () => owner.abort();

  function fit() {
    const ratio = Math.min(
      devicePixelRatio * (glass ? 1 : 1.45),
      2,
      1690 / Math.max(canvas.clientWidth, 1),
    );
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (width === canvas.width && height === canvas.height) return;
    canvas.width = width;
    canvas.height = height;
    if (glass && drawable(canvas)) canvas.requestPaint();
  }

  function draw(now: number) {
    if (!active() || !pass) return;
    const paused = motion.matches || still;
    if (uploaded && (paused || last === 0 || now - last >= 1000 / 45)) {
      if (!glass) {
        pointer[0] += (yaw - pointer[0]) * 0.105;
        pointer[1] += (pitch - pointer[1]) * 0.105;
      }
      last = now;
      started ||= now;
      try {
        pass.draw({
          uSize: [canvas.clientWidth, canvas.clientHeight],
          uPointer: pointer,
          uTime: paused ? 0 : (now - started) / 1000,
          uLight: document.documentElement.dataset['theme'] === 'light' ? 1 : 0,
        });
        if (canvas.dataset['gpu'] !== pass.backend) {
          canvas.dataset['gpu'] = pass.backend;
          display?.(pass.backend === 'webgpu' ? 'WebGPU' : 'WebGL2', !still);
        }
      } catch {
        fail();
        return;
      }
    }
    if (!paused) frame = requestAnimationFrame(draw);
  }

  async function load() {
    loading = true;
    let ready = await createPass(canvas, glass ? prism : sun, glass);
    if (!ready && !glass && !signal.aborted) {
      ready = createWebgl2Pass(canvas, sun);
      still = true;
    }
    if (!ready || signal.aborted) {
      ready?.destroy();
      fail();
      return;
    }
    pass = ready;
    const resize = new ResizeObserver(() => {
      sync();
    });
    resize.observe(canvas);
    signal.addEventListener('abort', () => resize.disconnect(), { once: true });
    const themeChanges = new MutationObserver(sync);
    themeChanges.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    signal.addEventListener('abort', () => themeChanges.disconnect(), { once: true });
    if (glass && drawable(canvas)) {
      const sheet = canvas.firstElementChild;
      if (sheet) {
        themeChanges.observe(sheet, { childList: true, subtree: true, characterData: true });
      }
      canvas.addEventListener(
        'paint',
        () => {
          const current = canvas.firstElementChild;
          if (!current || !active()) return;
          try {
            paintSheet(canvas, ready, current);
            uploaded = true;
          } catch {
            fail();
          }
        },
        { signal },
      );
    }
    sync();
  }

  function sync() {
    cancelAnimationFrame(frame);
    if (!active()) return;
    if (!pass) {
      if (!loading) void load().catch(fail);
      return;
    }
    fit();
    if (glass && drawable(canvas)) canvas.requestPaint();
    frame = requestAnimationFrame(draw);
  }
  const observer = new IntersectionObserver(([entry]) => {
    intersecting = entry?.isIntersecting ?? false;
    sync();
  });
  observer.observe(canvas);
  document.addEventListener('visibilitychange', sync, { signal });
  motion.addEventListener('change', glass ? fail : sync, { signal });
  if (!glass) {
    canvas.addEventListener(
      'pointerdown',
      (event) => {
        if (motion.matches || still || !event.isPrimary || event.button !== 0) return;
        canvas.setPointerCapture(event.pointerId);
        drag = { id: event.pointerId, x: event.clientX, yaw };
      },
      { signal },
    );
    canvas.addEventListener(
      'lostpointercapture',
      () => {
        orbit = yaw;
        drag = undefined;
      },
      { signal },
    );
  }
  window.addEventListener(
    'pointermove',
    (event) => {
      if (!active() || motion.matches || still) return;
      const box = canvas.getBoundingClientRect();
      const x = (event.clientX - box.x) / box.width;
      const y = (event.clientY - box.y) / box.height;
      if (glass) {
        pointer[0] = x;
        pointer[1] = y;
      } else {
        if (drag?.id === event.pointerId) {
          yaw = drag.yaw + ((drag.x - event.clientX) / box.width) * 4.2;
        } else if (!drag) {
          yaw = orbit + (x - 0.5) * 0.12;
        }
        pitch = Math.max(-0.095, Math.min(0.095, (y - 0.5) * 0.18));
      }
    },
    { passive: true, signal },
  );
  canvas.addEventListener('webglcontextlost', fail, { signal });
  signal.addEventListener(
    'abort',
    () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      pass?.destroy();
      delete canvas.dataset['gpu'];
      display?.('HTML', false);
    },
    { once: true },
  );
}
