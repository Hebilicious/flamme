/** Supported uniform scalar and vector types for cross-compiled hero shaders. */
export type UniformType = 'float' | 'vec2';

/** Texture binding declaration for a full-screen hero shader. */
export interface ShaderTexture {
  readonly name: string;
  readonly mipmaps: boolean;
}

/**
 * Full-screen fragment shader authored once in a strict GLSL ES 3.00 subset
 * accepted by both `toGlsl` (WebGL2) and `toWgsl` (WebGPU).
 */
export interface ShaderSource {
  readonly uniforms: Readonly<Record<string, UniformType>>;
  readonly textures: readonly ShaderTexture[];
  readonly body: string;
}

/** Full-screen triangle vertex shader for WebGL2 passes. */
export const glslVertex = `#version 300 es
in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

/** Wraps a shared `ShaderSource` into a complete GLSL ES 3.00 fragment shader. */
export const toGlsl = (source: ShaderSource): string =>
  [
    '#version 300 es',
    'precision highp float;',
    ...source.textures.map((texture) => `uniform sampler2D ${texture.name};`),
    ...Object.entries(source.uniforms).map(([name, type]) => `uniform ${type} ${name};`),
    'in vec2 vUv;',
    'out vec4 outColor;',
    'float atan2(float y, float x) { return atan(y, x); }',
    source.body,
  ].join('\n');
