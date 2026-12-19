/** Minimal structural WebGPU types so `brand/hero/src` type-checks cleanly without `@webgpu/types`. */

export interface WebGpuTextureView {
  readonly label?: string;
}

export interface WebGpuTexture {
  readonly width: number;
  readonly height: number;
  readonly mipLevelCount: number;
  createView(descriptor?: { baseMipLevel?: number; mipLevelCount?: number }): WebGpuTextureView;
  destroy(): void;
}

export interface WebGpuBuffer {
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  destroy(): void;
}

export interface WebGpuBindGroup {
  readonly label?: string;
}

export interface WebGpuBindGroupLayout {
  readonly label?: string;
}

export interface WebGpuSampler {
  readonly label?: string;
}

export interface WebGpuRenderPipeline {
  getBindGroupLayout(index: number): WebGpuBindGroupLayout;
}

export interface WebGpuRenderPassEncoder {
  setPipeline(pipeline: WebGpuRenderPipeline): void;
  setBindGroup(index: number, bindGroup: WebGpuBindGroup): void;
  draw(vertexCount: number): void;
  end(): void;
}

export interface WebGpuCommandEncoder {
  beginRenderPass(descriptor: {
    colorAttachments: readonly {
      view: WebGpuTextureView;
      loadOp: 'clear' | 'load';
      clearValue?: readonly [number, number, number, number];
      storeOp: 'store' | 'discard';
    }[];
  }): WebGpuRenderPassEncoder;
  copyTextureToBuffer(
    source: { texture: WebGpuTexture },
    destination: { buffer: WebGpuBuffer; bytesPerRow: number },
    copySize: readonly [number, number],
  ): void;
  finish(): unknown;
}

export interface WebGpuQueue {
  submit(commandBuffers: readonly unknown[]): void;
  writeBuffer(buffer: WebGpuBuffer, offset: number, data: ArrayBufferView): void;
  drawElementImageToTexture?(
    source: { source: Element },
    destination: { texture: WebGpuTexture; premultipliedAlpha: boolean },
  ): void;
  copyExternalImageToTexture(
    source: { source: ImageBitmap },
    destination: { texture: WebGpuTexture },
    copySize: readonly [number, number],
  ): void;
  onSubmittedWorkDone(): Promise<void>;
}

export interface WebGpuDevice {
  readonly queue: WebGpuQueue;
  createTexture(descriptor: {
    size: readonly [number, number];
    format: string;
    mipLevelCount?: number;
    usage: number;
  }): WebGpuTexture;
  createBuffer(descriptor: { size: number; usage: number }): WebGpuBuffer;
  createShaderModule(descriptor: { code: string }): unknown;
  createRenderPipelineAsync(descriptor: {
    layout: 'auto';
    vertex: { module: unknown; entryPoint: string };
    fragment: { module: unknown; entryPoint: string; targets: readonly { format: string }[] };
  }): Promise<WebGpuRenderPipeline>;
  createSampler(descriptor: {
    minFilter: 'linear';
    magFilter: 'linear';
    mipmapFilter?: 'linear';
  }): WebGpuSampler;
  createBindGroup(descriptor: {
    layout: WebGpuBindGroupLayout;
    entries: readonly { binding: number; resource: unknown }[];
  }): WebGpuBindGroup;
  createCommandEncoder(): WebGpuCommandEncoder;
  destroy(): void;
}

export interface WebGpuAdapter {
  readonly info: { readonly isFallbackAdapter: boolean; readonly description: string };
  requestDevice(): Promise<WebGpuDevice>;
}

export interface WebGpuApi {
  requestAdapter(options?: {
    powerPreference?: 'low-power' | 'high-performance';
  }): Promise<WebGpuAdapter | null>;
  getPreferredCanvasFormat(): string;
}

export interface WebGpuCanvasContext {
  configure(configuration: {
    device: WebGpuDevice;
    format: string;
    alphaMode: 'opaque' | 'premultiplied';
  }): void;
  unconfigure(): void;
  getCurrentTexture(): WebGpuTexture;
}
