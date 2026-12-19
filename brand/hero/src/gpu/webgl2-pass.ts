import type { Pass, UniformValues } from './pass.ts';
import { glslVertex, toGlsl } from './shader.ts';
import type { ShaderSource } from './shader.ts';

const compile = (gl: WebGL2RenderingContext, type: GLenum, source: string): WebGLShader => {
  const shader = gl.createShader(type);
  if (shader === null) throw new Error('WebGL cannot create a shader.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
};

/** Creates an opaque WebGL2 full-screen fragment shader pass on `canvas`. */
export const createWebgl2Pass = (canvas: HTMLCanvasElement, source: ShaderSource): Pass => {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    premultipliedAlpha: true,
    antialias: false,
    powerPreference: 'high-performance',
  });
  if (gl === null) throw new Error('WebGL 2 is not available.');
  gl.getExtension('KHR_parallel_shader_compile');
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, glslVertex));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, toGlsl(source)));
  gl.bindAttribLocation(program, 0, 'aPosition');
  gl.linkProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const textures = new Map(
    source.textures.map((texture, unit) => {
      const handle = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, handle);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        texture.mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
      );
      return [texture.name, { handle, unit, mipmaps: texture.mipmaps, width: 0, height: 0 }];
    }),
  );

  const bindTexture = (name: string) => {
    const found = textures.get(name);
    if (found === undefined) throw new Error(`Shader has no texture "${name}".`);
    gl.activeTexture(gl.TEXTURE0 + found.unit);
    gl.bindTexture(gl.TEXTURE_2D, found.handle);
    return found;
  };

  let locations: ReadonlyMap<string, WebGLUniformLocation | null> | undefined;
  const link = (): ReadonlyMap<string, WebGLUniformLocation | null> => {
    if (locations !== undefined) return locations;
    if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'WebGL program failed to link.');
    }
    gl.useProgram(program);
    for (const [unit, { name }] of source.textures.entries()) {
      gl.uniform1i(gl.getUniformLocation(program, name), unit);
    }
    locations = new Map(
      Object.keys(source.uniforms).map((name) => [name, gl.getUniformLocation(program, name)]),
    );
    return locations;
  };

  return {
    backend: 'webgl2',
    setElement: (name, element, width, height) => {
      const upload: unknown = Reflect.get(gl, 'texElementSubImage2D');
      if (typeof upload !== 'function') throw new Error('No WebGL element upload');
      const target = bindTexture(name);
      if (target.width !== width || target.height !== height) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA8,
          width,
          height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          null,
        );
        target.width = width;
        target.height = height;
      }
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      Reflect.apply(upload, gl, [gl.TEXTURE_2D, 0, 0, 0, element]);
      if (target.mipmaps) gl.generateMipmap(gl.TEXTURE_2D);
    },
    setImage: (name, image) => {
      const target = bindTexture(name);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      if (target.mipmaps) gl.generateMipmap(gl.TEXTURE_2D);
    },
    draw: (values: UniformValues) => {
      const uniforms = link();
      gl.viewport(0, 0, canvas.width, canvas.height);
      for (const [name, value] of Object.entries(values)) {
        const location = uniforms.get(name);
        if (location === undefined || location === null) continue;
        if (typeof value === 'number') gl.uniform1f(location, value);
        else gl.uniform2f(location, value[0], value[1]);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    idle: async () => {
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (fence === null) return;
      gl.flush();
      const waitFence = async (): Promise<void> => {
        if (gl.isContextLost() || gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 4));
        await waitFence();
      };
      await waitFence();
      gl.deleteSync(fence);
    },
    destroy: () => {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
};
