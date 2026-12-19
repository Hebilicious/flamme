import type { ShaderSource } from './shader.ts';
import { hardwareWebgl2, requestDevice } from './support.ts';
import { createWebgl2Pass } from './webgl2-pass.ts';

/** Active GPU backend selected by `createPass`. */
export type Backend = 'webgpu' | 'webgl2';

/** Per-frame shader uniform values. */
export type UniformValues = Readonly<Record<string, number | readonly [number, number]>>;

/** Backend-agnostic full-screen shader pass handle. */
export interface Pass {
  readonly backend: Backend;
  readonly setElement: (name: string, element: Element, width: number, height: number) => void;
  readonly setImage: (name: string, image: ImageBitmap) => void;
  readonly draw: (values: UniformValues) => void;
  readonly idle: () => Promise<void>;
  readonly destroy: () => void;
}

/** Creates an opaque hardware WebGPU pass when supported, falling back to hardware WebGL2. */
export const createPass = async (
  canvas: HTMLCanvasElement,
  source: ShaderSource,
  elements = false,
): Promise<Pass | undefined> => {
  const device = await requestDevice();
  if (device !== undefined) {
    const { createWebgpuPass } = await import('./webgpu-pass.ts');
    const pass =
      elements && !device.queue.drawElementImageToTexture
        ? undefined
        : await createWebgpuPass(canvas, source, device).catch(() => undefined);
    if (pass !== undefined) return pass;
    device.destroy();
  }
  if (
    elements &&
    (typeof WebGL2RenderingContext === 'undefined' ||
      typeof Reflect.get(WebGL2RenderingContext.prototype, 'texElementSubImage2D') !== 'function')
  )
    return undefined;
  if (!hardwareWebgl2()) return undefined;
  return createWebgl2Pass(canvas, source);
};
