import type { WebGpuApi, WebGpuDevice } from './webgpu-types.ts';

/** Renderer patterns treated as software rasterizers and skipped for GPU effects. */
export const softwareRenderer = /swiftshader|llvmpipe|softpipe|software/i;

/** WebGPU buffer usage flags used during hardware probing and uniform uploads. */
export const bufferUsage = { mapRead: 0x1, copyDst: 0x8, uniform: 0x40 } as const;

/** WebGPU texture usage flags used during hardware probing and texture uploads. */
export const textureUsage = {
  copySrc: 0x1,
  copyDst: 0x2,
  textureBinding: 0x4,
  renderAttachment: 0x10,
} as const;

const mapRead = 0x1;

const isWebGpuApi = (value: unknown): value is WebGpuApi =>
  typeof value === 'object' &&
  value !== null &&
  typeof Reflect.get(value, 'requestAdapter') === 'function' &&
  typeof Reflect.get(value, 'getPreferredCanvasFormat') === 'function';

/** Returns `navigator.gpu` when present and structurally valid. */
export const webgpuApi = (): WebGpuApi | undefined => {
  const gpu: unknown = Reflect.get(navigator, 'gpu');
  return isWebGpuApi(gpu) ? gpu : undefined;
};

const drawsPixels = async (device: WebGpuDevice): Promise<boolean> => {
  const texture = device.createTexture({
    size: [1, 1],
    format: 'rgba8unorm',
    usage: textureUsage.renderAttachment | textureUsage.copySrc,
  });
  const buffer = device.createBuffer({
    size: 4,
    usage: bufferUsage.mapRead | bufferUsage.copyDst,
  });
  const encoder = device.createCommandEncoder();
  encoder
    .beginRenderPass({
      colorAttachments: [
        {
          view: texture.createView(),
          loadOp: 'clear',
          clearValue: [1, 0.5, 0, 1],
          storeOp: 'store',
        },
      ],
    })
    .end();
  encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: 256 }, [1, 1]);
  device.queue.submit([encoder.finish()]);
  const pixel = await buffer.mapAsync(mapRead).then(
    () => Array.from(new Uint8Array(buffer.getMappedRange())),
    () => [],
  );
  texture.destroy();
  buffer.destroy();
  return pixel[0] === 255 && pixel[1] === 128 && pixel[2] === 0 && pixel[3] === 255;
};

const newDevice = async (): Promise<WebGpuDevice | undefined> => {
  const gpu = webgpuApi();
  if (gpu === undefined) return undefined;
  const adapter = await gpu.requestAdapter({ powerPreference: 'low-power' }).catch(() => null);
  if (
    adapter === null ||
    adapter.info.isFallbackAdapter ||
    softwareRenderer.test(adapter.info.description)
  ) {
    return undefined;
  }
  return adapter.requestDevice().catch(() => undefined);
};

let spare: WebGpuDevice | undefined;
let webgpu: Promise<boolean> | undefined;

const checkWebgpu = async (): Promise<boolean> => {
  const checked = await newDevice();
  if (checked === undefined) return false;
  if (await drawsPixels(checked)) {
    spare = checked;
    return true;
  }
  checked.destroy();
  return false;
};

/** Returns a verified hardware WebGPU device when available. */
export const requestDevice = async (): Promise<WebGpuDevice | undefined> => {
  if (!(await (webgpu ??= checkWebgpu()))) return undefined;
  const device = spare;
  spare = undefined;
  return device ?? newDevice();
};

const probeWebgl2Renderer = (): string | undefined => {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (gl === null) return undefined;
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = String(
    gl.getParameter(debug === null ? gl.RENDERER : debug.UNMASKED_RENDERER_WEBGL),
  );
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return renderer;
};

let webgl2: boolean | undefined;

/** Checks whether a hardware-accelerated WebGL2 context is available. */
export const hardwareWebgl2 = (): boolean => {
  if (webgl2 === undefined) {
    const renderer = probeWebgl2Renderer();
    webgl2 = renderer !== undefined && !softwareRenderer.test(renderer);
  }
  return webgl2;
};

/** Checks whether either hardware WebGPU or hardware WebGL2 is available. */
export const hardwareGpu = async (): Promise<boolean> =>
  (await (webgpu ??= checkWebgpu())) || hardwareWebgl2();
