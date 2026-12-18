import type { ShaderSource } from './shader.ts';
import { hardwareWebgl2, requestDevice } from './support.ts';
import { createWebgl2Pass } from './webgl2-pass.ts';

/** Active GPU backend selected by `createPass`. */
export type Backend = 'webgpu' | 'webgl2';

/** Per-frame shader uniform values. */
export type UniformValues = Readonly<Record<string, number | readonly [number, number]>>;

/** Canvas alpha configuration for a full-screen render pass. */
export interface PassOptions {
  readonly alpha: boolean;
}

/** Backend-agnostic full-screen shader pass handle. */
export interface Pass {
  readonly backend: Backend;
  readonly setImage: (name: string, image: ImageBitmap) => void;
  readonly draw: (values: UniformValues) => void;
  readonly idle: () => Promise<void>;
  readonly destroy: () => void;
}

/** Creates a hardware WebGPU pass when supported, falling back to hardware WebGL2. */
export const createPass = async (
  canvas: HTMLCanvasElement,
  source: ShaderSource,
  options: PassOptions,
): Promise<Pass | undefined> => {
  const device = await requestDevice();
  if (device !== undefined) {
    const { createWebgpuPass } = await import('./webgpu-pass.ts');
    const pass = await createWebgpuPass(canvas, source, options, device).catch(() => undefined);
    if (pass !== undefined) return pass;
    device.destroy();
  }
  if (!(await hardwareWebgl2())) return undefined;
  return createWebgl2Pass(canvas, source, options);
};
