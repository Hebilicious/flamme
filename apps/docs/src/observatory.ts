import { createPass, type Pass } from '../../../brand/hero/src/gpu/pass.ts';
import type { ShaderSource } from '../../../brand/hero/src/gpu/shader.ts';

const uniforms = { uSize: 'vec2', uPointer: 'vec2', uTime: 'float', uLight: 'float' } as const;

const sky: ShaderSource = {
  uniforms,
  textures: [],
  body: `
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 p = (uv - vec2(0.5,0.5)) * uSize / uSize.y;
  vec2 lens = (uv - uPointer) * uSize / uSize.y;
  float t = uTime * 0.09;
  float caustic = p.y + 0.25 * sin(p.x * 3.5 + t) + 0.11 * cos(p.x * 6.1 - t);
  float veil = 0.03 * exp(-abs(caustic) * 8.0) + 0.03 * exp(-dot(lens,lens) * 9.0);
  vec2 orbit = p * vec2(0.47,1.0) + vec2(0.23,0.27);
  float phase = length(orbit) * 4.0 - t * 0.06;
  float ring = max(0.0, 1.0 - abs(fract(phase) - 0.5) * 220.0);
  vec2 cell = p * 18.0 + vec2(0.0,t);
  vec2 id = floor(cell);
  float seed = fract(sin(dot(id,vec2(12.9898,78.233))) * 4375.5);
  float dust = smoothstep(0.8,1.0,seed) * max(0.0,1.0 - length(fract(cell) - vec2(seed * 0.7,0.53)) * 24.0);
  float energy = veil + ring * 0.08 + dust * (0.38 + 0.25 * sin(seed * 67.0 + t * 8.0));
  vec3 base = mix(vec3(0.024,0.027,0.047),vec3(0.98,0.969,0.941),uLight);
  outColor = vec4(base + mix(vec3(1.0,0.62,0.28),vec3(-0.36,-0.65,-1.0),uLight) * energy,1.0);
}`,
};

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
  display?: (backend: string) => void,
) {
  const { signal } = owner;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (motion.matches || (glass && !drawable(canvas))) return;
  const pointer: [number, number] = [-1, -1];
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
    const ratio = glass ? Math.min(devicePixelRatio, 2) : 0.65;
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (width === canvas.width && height === canvas.height) return;
    canvas.width = width;
    canvas.height = height;
    if (glass && drawable(canvas)) canvas.requestPaint();
  }

  function draw(now: number) {
    if (!active() || !pass) return;
    if (uploaded && now - last >= 1000 / 40) {
      last = now;
      started ||= now;
      try {
        pass.draw({
          uSize: [canvas.clientWidth, canvas.clientHeight],
          uPointer: pointer,
          uTime: (now - started) / 1000,
          uLight: document.documentElement.dataset['theme'] === 'light' ? 1 : 0,
        });
        if (canvas.dataset['gpu'] !== pass.backend) {
          canvas.dataset['gpu'] = pass.backend;
          display?.(pass.backend === 'webgpu' ? 'WebGPU' : 'WebGL2');
        }
      } catch {
        fail();
        return;
      }
    }
    frame = requestAnimationFrame(draw);
  }

  async function load() {
    loading = true;
    const ready = await createPass(canvas, glass ? prism : sky, glass);
    if (!ready || signal.aborted) {
      ready?.destroy();
      fail();
      return;
    }
    pass = ready;
    const resize = new ResizeObserver(() => {
      if (active()) fit();
    });
    resize.observe(canvas);
    signal.addEventListener('abort', () => resize.disconnect(), { once: true });
    if (glass && drawable(canvas)) {
      const sheet = canvas.firstElementChild;
      const repaint = () => {
        if (active()) canvas.requestPaint();
      };
      const themeChanges = new MutationObserver(repaint);
      themeChanges.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });
      if (sheet) {
        themeChanges.observe(sheet, { childList: true, subtree: true, characterData: true });
      }
      signal.addEventListener('abort', () => themeChanges.disconnect(), { once: true });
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
  motion.addEventListener('change', fail, { signal });
  window.addEventListener(
    'pointermove',
    (event) => {
      if (!active()) return;
      const box = canvas.getBoundingClientRect();
      pointer[0] = (event.clientX - box.x) / box.width;
      pointer[1] = (event.clientY - box.y) / box.height;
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
      display?.('HTML');
    },
    { once: true },
  );
}
