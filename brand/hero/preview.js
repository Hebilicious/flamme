var pj=Object.defineProperty;var Xj=(E,H)=>{for(var $ in H)pj(E,$,{get:H[$],enumerable:!0,configurable:!0,set:(j)=>H[$]=()=>j})};var x=(E,H)=>()=>(E&&(H=E(E=0)),H);var Nj,n,f,uj=(E)=>typeof E==="object"&&E!==null&&typeof Reflect.get(E,"requestAdapter")==="function"&&typeof Reflect.get(E,"getPreferredCanvasFormat")==="function",Kj=()=>{let E=Reflect.get(navigator,"gpu");return uj(E)?E:void 0},cj=async(E)=>{let H=E.createTexture({size:[1,1],format:"rgba8unorm",usage:f.renderAttachment|f.copySrc}),$=E.createBuffer({size:4,usage:n.mapRead|n.copyDst}),j=E.createCommandEncoder();j.beginRenderPass({colorAttachments:[{view:H.createView(),loadOp:"clear",clearValue:[1,0.5,0,1],storeOp:"store"}]}).end(),j.copyTextureToBuffer({texture:H},{buffer:$,bytesPerRow:256},[1,1]),E.queue.submit([j.finish()]);let J=await $.mapAsync(1).then(()=>Array.from(new Uint8Array($.getMappedRange())),()=>[]);return H.destroy(),$.destroy(),J[0]===255&&J[1]===128&&J[2]===0&&J[3]===255},qj=async()=>{let E=Kj();if(E===void 0)return;let H=await E.requestAdapter({powerPreference:"low-power"}).catch(()=>null);if(H===null||H.info.isFallbackAdapter||Nj.test(H.info.description))return;return H.requestDevice().catch(()=>{return})},Jj,Vj,Ij=async()=>{let E=await qj();if(E===void 0)return!1;if(await cj(E))return Jj=E,!0;return E.destroy(),!1},Aj=async()=>{if(!await(Vj??=Ij()))return;let E=Jj;return Jj=void 0,E??qj()},Hj=()=>{let E=document.createElement("canvas").getContext("webgl2");if(E===null)return;let H=E.getExtension("WEBGL_debug_renderer_info"),$=String(E.getParameter(H===null?E.RENDERER:H.UNMASKED_RENDERER_WEBGL));return E.getExtension("WEBGL_lose_context")?.loseContext(),$},oj=()=>new Promise((E)=>{if(typeof Worker==="undefined"||typeof OffscreenCanvas==="undefined"){E(Hj());return}let H=URL.createObjectURL(new Blob([`
let renderer = null;
try {
  const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
  if (gl !== null) {
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    renderer = String(gl.getParameter(debug === null ? gl.RENDERER : debug.UNMASKED_RENDERER_WEBGL));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
} catch {}
postMessage(renderer);
`],{type:"text/javascript"})),$=new Worker(H),j=(J)=>{URL.revokeObjectURL(H),E(J)};$.addEventListener("message",(J)=>j(typeof J.data==="string"?J.data:Hj())),$.addEventListener("error",()=>j(Hj()))}),lj,$j=()=>lj??=oj().then((E)=>E!==void 0&&!Nj.test(E)),s=async()=>await(Vj??=Ij())||await $j(),Mj=(E)=>{let H=Reflect.get(globalThis,"scheduler"),$=typeof H==="object"&&H!==null?Reflect.get(H,"postTask"):void 0;if(typeof $==="function")return Promise.resolve(Reflect.apply($,H,[()=>{return},{delay:E}])).then(()=>{return});return new Promise((j)=>setTimeout(j,E))};var g=x(()=>{Nj=/swiftshader|llvmpipe|softpipe|software/i,n={mapRead:1,copyDst:8,uniform:64},f={copySrc:1,copyDst:2,textureBinding:4,renderAttachment:16}});var kj=(E,H)=>Math.min(1-H/2,Math.max(H/2,E)),t=(E,H,$)=>{let j=E/H,J=j>$.aspect?[1,$.aspect/j]:[j/$.aspect,1];J[0]/=$.zoom,J[1]/=$.zoom;let B=kj($.focusX-($.targetX-0.5)*J[0],J[0]);return{span:J,center:[B,kj(0.5,J[1])]}};var Fj=`#version 300 es
in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`,Lj=(E)=>["#version 300 es","precision highp float;",...E.textures.map((H)=>`uniform sampler2D ${H.name};`),...Object.entries(E.uniforms).map(([H,$])=>`uniform ${$} ${H};`),"in vec2 vUv;","out vec4 outColor;","float atan2(float y, float x) { return atan(y, x); }",E.body].join(`
`);var zj=(E,H,$)=>{let j=E.createShader(H);if(j===null)throw new Error("WebGL cannot create a shader.");return E.shaderSource(j,$),E.compileShader(j),j},Wj=(E,H,$)=>{let j=E.getContext("webgl2",{alpha:$.alpha,premultipliedAlpha:!0,antialias:!1,powerPreference:"high-performance"});if(j===null)throw new Error("WebGL 2 is not available.");j.getExtension("KHR_parallel_shader_compile");let J=j.createProgram();j.attachShader(J,zj(j,j.VERTEX_SHADER,Fj)),j.attachShader(J,zj(j,j.FRAGMENT_SHADER,Lj(H))),j.bindAttribLocation(J,0,"aPosition"),j.linkProgram(J),j.bindBuffer(j.ARRAY_BUFFER,j.createBuffer()),j.bufferData(j.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),j.STATIC_DRAW),j.enableVertexAttribArray(0),j.vertexAttribPointer(0,2,j.FLOAT,!1,0,0);let B=new Map(H.textures.map((_,Z)=>{let M=j.createTexture();return j.activeTexture(j.TEXTURE0+Z),j.bindTexture(j.TEXTURE_2D,M),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_WRAP_S,j.CLAMP_TO_EDGE),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_WRAP_T,j.CLAMP_TO_EDGE),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_MAG_FILTER,j.LINEAR),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_MIN_FILTER,_.mipmaps?j.LINEAR_MIPMAP_LINEAR:j.LINEAR),[_.name,{handle:M,unit:Z,mipmaps:_.mipmaps}]})),X=(_)=>{let Z=B.get(_);if(Z===void 0)throw new Error(`Shader has no texture "${_}".`);return j.activeTexture(j.TEXTURE0+Z.unit),j.bindTexture(j.TEXTURE_2D,Z.handle),Z},A,V=()=>{if(A!==void 0)return A;if(j.getProgramParameter(J,j.LINK_STATUS)!==!0)throw new Error(j.getProgramInfoLog(J)??"WebGL program failed to link.");j.useProgram(J);for(let[_,{name:Z}]of H.textures.entries())j.uniform1i(j.getUniformLocation(J,Z),_);return A=new Map(Object.keys(H.uniforms).map((_)=>[_,j.getUniformLocation(J,_)])),A};return{backend:"webgl2",setImage:(_,Z)=>{let M=X(_);if(j.texImage2D(j.TEXTURE_2D,0,j.RGBA,j.RGBA,j.UNSIGNED_BYTE,Z),M.mipmaps)j.generateMipmap(j.TEXTURE_2D)},draw:(_)=>{let Z=V();j.viewport(0,0,E.width,E.height);for(let[M,U]of Object.entries(_)){let F=Z.get(M);if(F===void 0||F===null)continue;if(typeof U==="number")j.uniform1f(F,U);else j.uniform2f(F,U[0],U[1])}j.drawArrays(j.TRIANGLES,0,3)},idle:async()=>{let _=j.fenceSync(j.SYNC_GPU_COMMANDS_COMPLETE,0);if(_===null)return;j.flush();let Z=async()=>{if(j.isContextLost()||j.getSyncParameter(_,j.SYNC_STATUS)===j.SIGNALED)return;await Mj(4),await Z()};await Z(),j.deleteSync(_)},destroy:()=>{j.getExtension("WEBGL_lose_context")?.loseContext()}}};var Uj=x(()=>{g()});var Tj,a,u=(E)=>{let H=Tj[E];if(H===void 0)throw new Error(`Unsupported shader type "${E}".`);return H},ij=(E,H,$)=>{let j=$.split(",").map((X)=>X.trim().split(/\s+/)).filter((X)=>X.length===2),J=j.map(([X,A])=>`${A}_: ${u(X)}`).join(", "),B=j.map(([,X])=>`
  var ${X} = ${X}_;`).join("");return`fn ${H}(${J}) -> ${u(E)} {${B}`},nj=(E)=>{let H=E.body.lastIndexOf("void main() {"),$=E.body.lastIndexOf("}");if(H<0||$<H)throw new Error("Shader body must end with void main().");let j=`${E.body.slice(0,H)}fn shade(vUv: vec2f) -> vec4f {
  var outColor: vec4f;${E.body.slice(H+13,$)}  return outColor;
}
`,J=Object.keys(E.uniforms),B=new RegExp(`(?<![.\\w])(${J.join("|")})\\b`,"g"),X=j.replace(new RegExp(`^(${a}) (\\w+)\\(([^)]*)\\) \\{$`,"gm"),(A,V,_,Z)=>ij(V,_,Z)).replace(new RegExp(`^const (${a}) (\\w+) =`,"gm"),(A,V,_)=>`const ${_}: ${u(V)} =`).replace(new RegExp(`\\b(${a}) (\\w+) =`,"g"),(A,V,_)=>`var ${_}: ${u(V)} =`).replace(new RegExp(`\\b(${a})\\(`,"g"),(A,V)=>`${u(V)}(`).replace(/\btextureLod\((\w+), /g,"textureSampleLevel($1, $1Sampler, ").replace(/\btexture\((\w+), /g,"textureSample($1, $1Sampler, ");return J.length===0?X:X.replace(B,"u.$1")},_j=(E)=>Object.keys(E.uniforms),Gj=(E)=>{let H=_j(E),$=H.length===0?"":`struct Uniforms {
${H.map((J)=>`  @align(16) ${J}: ${u(E.uniforms[J]??"")},`).join(`
`)}
}
@group(0) @binding(0) var<uniform> u: Uniforms;
`,j=E.textures.map((J,B)=>`@group(0) @binding(${1+B*2}) var ${J.name}: texture_2d<f32>;
@group(0) @binding(${2+B*2}) var ${J.name}Sampler: sampler;
`).join("");return`${$}${j}
struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vertexMain(@builtin(vertex_index) index: u32) -> Varyings {
  let corners = array(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let corner = corners[index];
  return Varyings(vec4f(corner, 0.0, 1.0), corner * 0.5 + 0.5);
}

${nj(E)}
@fragment
fn fragmentMain(input: Varyings) -> @location(0) vec4f {
  return shade(input.uv);
}
`};var Cj=x(()=>{Tj={float:"f32",vec2:"vec2f",vec3:"vec3f",vec4:"vec4f",int:"i32"},a=Object.keys(Tj).join("|")});var Rj={};Xj(Rj,{createWebgpuPass:()=>ej});var Qj="rgba8unorm",rj=`
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;
struct Varyings { @builtin(position) position: vec4f, @location(0) uv: vec2f }
@vertex
fn vertexMain(@builtin(vertex_index) index: u32) -> Varyings {
  let corners = array(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let corner = corners[index];
  return Varyings(vec4f(corner, 0.0, 1.0), vec2f(corner.x * 0.5 + 0.5, 0.5 - corner.y * 0.5));
}
@fragment
fn fragmentMain(input: Varyings) -> @location(0) vec4f {
  return textureSampleLevel(source, linear, input.uv, 0.0);
}
`,sj=(E,H)=>Math.floor(Math.log2(Math.max(E,H)))+1,tj=(E)=>typeof E==="object"&&E!==null&&typeof Reflect.get(E,"configure")==="function"&&typeof Reflect.get(E,"getCurrentTexture")==="function",aj=async(E)=>{let H=E.createShaderModule({code:rj}),$=await E.createRenderPipelineAsync({layout:"auto",vertex:{module:H,entryPoint:"vertexMain"},fragment:{module:H,entryPoint:"fragmentMain",targets:[{format:Qj}]}}),j=E.createSampler({minFilter:"linear",magFilter:"linear"});return(J)=>{let B=E.createCommandEncoder();for(let X=1;X<J.mipLevelCount;X++){let A=E.createBindGroup({layout:$.getBindGroupLayout(0),entries:[{binding:0,resource:J.createView({baseMipLevel:X-1,mipLevelCount:1})},{binding:1,resource:j}]}),V=B.beginRenderPass({colorAttachments:[{view:J.createView({baseMipLevel:X,mipLevelCount:1}),loadOp:"clear",storeOp:"store"}]});V.setPipeline($),V.setBindGroup(0,A),V.draw(3),V.end()}E.queue.submit([B.finish()])}},ej=async(E,H,$,j)=>{let J=Kj();if(J===void 0)throw new Error("WebGPU is not available.");let{queue:B}=j,X=J.getPreferredCanvasFormat(),A=j.createShaderModule({code:Gj(H)}),[V,_]=await Promise.all([j.createRenderPipelineAsync({layout:"auto",vertex:{module:A,entryPoint:"vertexMain"},fragment:{module:A,entryPoint:"fragmentMain",targets:[{format:X}]}}),H.textures.some((I)=>I.mipmaps)?aj(j):()=>{}]),Z=_j(H),M=new Float32Array(Math.max(1,Z.length)*4),U=j.createBuffer({size:M.byteLength,usage:n.uniform|n.copyDst}),F=j.createSampler({minFilter:"linear",magFilter:"linear",mipmapFilter:"linear"}),D=j.createTexture({size:[1,1],format:Qj,usage:f.textureBinding}),T=new Map(H.textures.map((I)=>[I.name,{mipmaps:I.mipmaps,texture:D}])),L,C=E.getContext("webgpu");if(!tj(C))throw new Error("Canvas has no WebGPU context.");C.configure({device:j,format:X,alphaMode:$.alpha?"premultiplied":"opaque"});let P=(I,N,Q)=>{let O=T.get(I);if(O===void 0)throw new Error(`Shader has no texture "${I}".`);if(O.texture!==D&&O.texture.width===N&&O.texture.height===Q)return O.texture;if(O.texture!==D)O.texture.destroy();return O.texture=j.createTexture({size:[N,Q],format:Qj,mipLevelCount:O.mipmaps?sj(N,Q):1,usage:f.textureBinding|f.copyDst|f.renderAttachment}),L=void 0,O.texture},h=()=>L??=j.createBindGroup({layout:V.getBindGroupLayout(0),entries:[...Z.length===0?[]:[{binding:0,resource:{buffer:U}}],...H.textures.flatMap((I,N)=>[{binding:1+N*2,resource:(T.get(I.name)?.texture??D).createView()},{binding:2+N*2,resource:F}])]});return{backend:"webgpu",setImage:(I,N)=>{let Q=P(I,N.width,N.height);if(B.copyExternalImageToTexture({source:N},{texture:Q},[N.width,N.height]),Q.mipLevelCount>1)_(Q)},draw:(I)=>{for(let[O,S]of Z.entries()){let Y=I[S];if(Y===void 0)continue;if(typeof Y==="number")M[O*4]=Y;else M.set(Y,O*4)}B.writeBuffer(U,0,M);let N=j.createCommandEncoder(),Q=N.beginRenderPass({colorAttachments:[{view:C.getCurrentTexture().createView(),loadOp:"clear",clearValue:[0,0,0,0],storeOp:"store"}]});Q.setPipeline(V),Q.setBindGroup(0,h()),Q.draw(3),Q.end(),B.submit([N.finish()])},idle:()=>B.onSubmittedWorkDone(),destroy:()=>{C.unconfigure(),j.destroy()}}};var Sj=x(()=>{g();Cj()});var Pj=async(E,H,$)=>{let j=await Aj();if(j!==void 0){let{createWebgpuPass:J}=await Promise.resolve().then(() => (Sj(),Rj)),B=await J(E,H,$,j).catch(()=>{return});if(B!==void 0)return B;j.destroy()}if(!await $j())return;return Wj(E,H,$)};var yj=x(()=>{g();Uj()});var bj;var wj=x(()=>{bj={uniforms:{uResolution:"vec2",uSpan:"vec2",uCenter:"vec2",uCamera:"vec2",uLight:"vec2",uTime:"float",uReveal:"float",uFocus:"float",uActive:"float",uImageSize:"vec2",uArtPad:"float",uPlateRect:"vec2"},textures:[{name:"uPlate",mipmaps:!0},{name:"uClean",mipmaps:!1},{name:"uData",mipmaps:!1}],body:`const float ASPECT = 2400.0 / 1028.0;
const vec2 SUN = vec2(0.500, 0.445);
const vec2 SUN_REFLECT = vec2(0.500, 0.880);
const vec2 ECLIPSE = vec2(0.276, 0.312);
const vec2 OCULUS = vec2(0.500, 0.080);

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float box(vec2 uv, vec4 rect, float feather) {
  vec2 lo = smoothstep(rect.xy - feather, rect.xy + feather, uv);
  vec2 hi = 1.0 - smoothstep(rect.zw - feather, rect.zw + feather, uv);
  return lo.x * lo.y * hi.x * hi.y;
}

float disc(vec2 uv, vec2 center, float radius, float feather) {
  vec2 d = (uv - center) * vec2(ASPECT, 1.0);
  return 1.0 - smoothstep(radius - feather, radius + feather, length(d));
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float solarGoldOf(vec3 c) {
  float warm = (c.r - c.b) * smoothstep(-0.02, 0.22, c.g - c.b * 0.85);
  return smoothstep(0.08, 0.34, warm) * smoothstep(0.32, 0.85, luma(c));
}

float prismOf(vec3 c) {
  float cool = c.b - c.g * 0.65;
  float magenta = min(c.r, c.b) - c.g * 0.72;
  float cyan = min(c.g, c.b) - c.r * 0.55;
  return smoothstep(0.03, 0.20, max(max(cool, magenta), cyan)) * smoothstep(0.26, 0.80, luma(c));
}

float titaniumOf(vec3 c) {
  float hi = max(c.r, max(c.g, c.b));
  float lo = min(c.r, min(c.g, c.b));
  float sat = hi - lo;
  return smoothstep(0.06, 0.26, luma(c)) * (1.0 - smoothstep(0.18, 0.42, sat));
}

vec2 toArt(vec2 uv) {
  return vec2((uv.x * uImageSize.x - uArtPad) / 2400.0, uv.y);
}

vec2 toImage(vec2 screen) {
  vec2 uv = vec2(screen.x, 1.0 - screen.y);
  return (uv - 0.5) * uSpan + uCenter;
}

vec2 plateUv(vec2 uv) {
  return vec2((uv.x - uPlateRect.x) / uPlateRect.y, uv.y);
}

vec4 data(vec2 uv) {
  return texture(uData, uv);
}

vec2 parallax(vec2 uv, vec2 shift) {
  vec2 p = uv;
  for (int iteration = 0; iteration < 4; iteration++) {
    float depth = data(p).r;
    p = uv - shift * (depth - uFocus);
  }
  return p;
}

void main() {
  vec2 screen = vUv;
  vec2 base = toImage(screen);
  float t = uTime;

  vec2 edge = min(base, 1.0 - base);
  vec2 shift = uCamera * vec2(0.014, 0.009) * smoothstep(0.0, 0.05, edge.x) * smoothstep(0.0, 0.05, edge.y);

  vec2 fgUv = parallax(base, shift);
  vec2 bgUv = base - shift * (data(base).r * 0.35 - uFocus * 0.35);

  float matte = data(fgUv).g;
  float cut = data(bgUv).b;

  vec3 fg = texture(uPlate, plateUv(fgUv)).rgb;
  vec3 plateBg = texture(uPlate, plateUv(bgUv)).rgb;
  vec3 cleanBg = texture(uClean, bgUv).rgb;
  vec3 bg = mix(plateBg, cleanBg, cut);

  float apart = length((fgUv - bgUv) * uImageSize);
  float layered = smoothstep(0.25, 2.5, apart);
  float front = mix(1.0, matte, layered);
  vec3 color = mix(bg, fg, front);
  vec2 uv = mix(bgUv, fgUv, front);
  vec2 art = toArt(uv);

  vec3 glowLow = textureLod(uPlate, plateUv(uv), 4.2).rgb;
  vec3 glowWide = textureLod(uPlate, plateUv(uv), 6.2).rgb;

  float pulse = 0.5 + 0.5 * sin(t * 1.45);
  float wobble = pulse - 0.5;

  float gold = solarGoldOf(color);
  float prism = prismOf(color);
  float titanium = titaniumOf(color);

  vec2 sunVec = (art - SUN) * vec2(ASPECT, 1.0);
  float sunDist = length(sunVec);
  float sunAngle = atan2(sunVec.y, sunVec.x);
  float coronaRing = 1.0 - smoothstep(0.025, 0.105, abs(sunDist - 0.140));
  float coronaOrbit =
    pow(0.5 + 0.5 * cos(sunAngle * 2.0 - t * 0.72), 5.0) +
    pow(0.5 + 0.5 * cos(sunAngle * 3.0 + t * 0.48), 7.0) * 0.55;
  float sunDisc = disc(art, SUN, 0.21, 0.09);
  float reflectDisc = disc(art, SUN_REFLECT, 0.22, 0.10);

  vec2 ecVec = (art - ECLIPSE) * vec2(ASPECT, 1.0);
  float ecDist = length(ecVec);
  float ecAngle = atan2(ecVec.y, ecVec.x);
  float ecRing = 1.0 - smoothstep(0.008, 0.036, abs(ecDist - 0.072));
  float ecOrbit = pow(0.5 + 0.5 * cos(ecAngle - t * 0.55), 10.0);

  vec3 lit = color;
  lit += vec3(1.0, 0.84, 0.42) * coronaRing * coronaOrbit * (0.24 + 0.22 * uActive) * (0.45 + gold * 0.55);
  lit += color * sunDisc * gold * (0.16 * wobble + 0.16 * uActive);
  lit += vec3(1.0, 0.78, 0.34) * reflectDisc * gold * (0.12 * wobble + 0.10 * uActive);
  lit += vec3(1.0, 0.86, 0.48) * ecRing * (0.14 + 0.42 * ecOrbit);

  float crownZone = box(art, vec4(0.24, 0.18, 0.76, 0.68), 0.04);
  float prismWave = pow(0.5 + 0.5 * sin(art.x * 18.0 - art.y * 9.0 - t * 1.35), 7.0);
  vec3 prismTint = mix(vec3(0.68, 0.58, 1.0), vec3(0.45, 0.92, 1.0), 0.5 + 0.5 * sin(art.x * 12.0 + t * 0.8));
  lit += prismTint * crownZone * prism * (0.24 + 0.58 * prismWave);

  float floorZone = box(art, vec4(0.02, 0.67, 0.98, 0.99), 0.03);
  float radialDist = length((art - vec2(0.50, 0.69)) * vec2(ASPECT * 0.75, 1.35));
  float conduitWave = pow(0.5 + 0.5 * sin(radialDist * 22.0 - t * 1.75), 9.0);
  lit += vec3(1.0, 0.78, 0.30) * floorZone * gold * (0.16 + 0.44 * conduitWave);

  float oculusDisc = disc(art, OCULUS, 0.32, 0.16);
  float oculusBreath = 0.08 * sin(t * 0.95) + 0.04 * sin(t * 2.1 + 0.7);
  lit += glowLow * solarGoldOf(glowLow) * (sunDisc * 0.32 + crownZone * 0.16) * (0.42 + 0.35 * wobble);
  lit += glowWide * solarGoldOf(glowWide) * oculusDisc * (0.18 + oculusBreath);

  vec2 texel = 1.0 / uImageSize;
  float dx = data(uv + vec2(texel.x * 2.0, 0.0)).r - data(uv - vec2(texel.x * 2.0, 0.0)).r;
  float dy = data(uv + vec2(0.0, texel.y * 2.0)).r - data(uv - vec2(0.0, texel.y * 2.0)).r;
  vec3 normal = normalize(vec3(-dx * 52.0, dy * 52.0, 1.0));
  vec3 lightDir = normalize(vec3(uLight, 0.90));
  float spec = pow(max(dot(reflect(-lightDir, normal), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);
  lit += vec3(0.98, 0.88, 0.68) * spec * titanium * (0.24 + 0.28 * uActive);
  lit += prismTint * spec * prism * (0.30 + 0.28 * uActive);

  vec3 motes = vec3(0.0);
  for (int layer = 0; layer < 3; layer++) {
    float fl = float(layer);
    float scale = 15.0 + fl * 9.0;
    vec2 p = screen * vec2(uResolution.x / uResolution.y, 1.0) * scale;
    p += uCamera * (1.8 + fl * 2.5);
    p.y += t * (0.13 + fl * 0.08);
    p.x += sin(t * 0.24 + fl * 1.6) * 0.42;
    vec2 cell = floor(p);
    vec2 local = fract(p) - 0.5;
    float seed = hash(cell + fl * 31.0);
    if (seed > 0.905) {
      vec2 offset = vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5;
      float d = length(local - offset * 0.7);
      float size = 0.032 + 0.042 * hash(cell + 1.9);
      float twinkle = 0.5 + 0.5 * sin(t * (0.9 + seed * 2.2) + seed * 37.0);
      vec3 tint = mix(vec3(1.0, 0.86, 0.48), vec3(0.76, 0.68, 1.0), step(0.968, seed));
      motes += tint * smoothstep(size, 0.0, d) * twinkle * (0.34 - fl * 0.08);
    }
  }
  lit += motes;

  lit = mix(color, lit, smoothstep(0.0, 1.0, uReveal));
  outColor = vec4(lit, 1.0);
}
`}});var fj={};Xj(fj,{createPlate:()=>EE});var jE=0.52,xj=(...E)=>{for(let H of E)H?.close()},e=(E)=>E.status==="fulfilled"?E.value:void 0,jj=async(E,H)=>{let $=await fetch(E,{signal:H});if(!$.ok)throw new Error(`${E}: ${$.status}`);let j=await $.blob();if(H.aborted)throw new Error("Aborted");return createImageBitmap(j,{premultiplyAlpha:"none"})},EE=async(E,H,$,j)=>{if(j.aborted||!await s()||j.aborted)return;let J=1,B=()=>{let q=Math.min(window.devicePixelRatio,1.75)*J,W=Math.max(1,Math.round(E.clientWidth*q)),k=Math.max(1,Math.round(E.clientHeight*q));if(E.width!==W||E.height!==k)E.width=W,E.height=k};B();let[X,A,V,_]=await Promise.allSettled([Pj(E,bj,{alpha:!1}),jj(H.plate,j),jj(H.clean,j),jj(H.data,j)]),Z=e(X),M=e(A),U=e(V),F=e(_);if(j.aborted||Z===void 0||M===void 0||U===void 0||F===void 0){xj(M,U,F),Z?.destroy();return}let D="uploading",T=0,L=()=>D==="disposed"||j.aborted,C=()=>{if(D==="disposed")return;D="disposed",cancelAnimationFrame(T),T=0,Z.destroy()};j.addEventListener("abort",C,{once:!0});let P=H.plateRect,h=[F.width,F.height],I=[["uClean",U],["uData",F],["uPlate",M]],N=async()=>{let q=I.shift();if(q===void 0)return!L();let[W,k]=q;if(L())return k.close(),!1;try{Z.setImage(W,k)}finally{k.close()}if(await Z.idle(),L())return!1;return N()};try{if(!await N()||L()){C();return}}catch{C();return}finally{xj(...I.map((q)=>q[1])),I.length=0}D="paused";let Q={x:0,y:0,active:0},O={x:0,y:0,active:0},S=performance.now(),Y=0,m=0,y=0,v=(q={})=>{if(D==="disposed")return;B();let{span:W,center:k}=t(E.width,E.height,$()),o=(performance.now()-S)/1000,b=q.time??o,G=q.camera??[O.x+Math.sin(b*0.29)*0.2,O.y+Math.cos(b*0.21)*0.1];Z.draw({uResolution:[E.width,E.height],uSpan:W,uCenter:k,uCamera:G,uLight:[O.x*1.4,-O.y*1.4+0.35],uTime:b,uReveal:q.reveal??Math.min(1,o/2.2),uFocus:jE,uActive:O.active,uImageSize:h,uArtPad:H.artPad,uPlateRect:P})},r=(q)=>{let W=y===0?0:q-y;if(y=q,W===0||W>250)return;if(m+=W,Y+=1,Y<8)return;let k=m/Y;if(Y=0,m=0,k>26)J=Math.max(0.45,J*0.8);else if(k<18)J=Math.min(1,J/0.8)},d=(q)=>{if(D!=="running")return;if(r(q),O.x+=(Q.x-O.x)*0.05,O.y+=(Q.y-O.y)*0.05,O.active+=(Q.active-O.active)*0.06,v(),D==="running")T=requestAnimationFrame(d)};if(window.matchMedia("(pointer: fine)").matches)window.addEventListener("pointermove",(q)=>{Q.x=q.clientX/window.innerWidth*2-1,Q.y=q.clientY/window.innerHeight*2-1,Q.active=1},{passive:!0,signal:j}),document.addEventListener("pointerleave",()=>{Q.active=0},{signal:j});return v({reveal:0}),{backend:Z.backend,render:v,start:()=>{if(D!=="paused")return;D="running",y=0,T=requestAnimationFrame(d)},stop:()=>{if(D!=="running")return;D="paused",cancelAnimationFrame(T),T=0},setActive:(q)=>{Q.active=q?1:0},setPlate:async(q,W)=>{if(L())return;let k=await jj(q,j);if(L()){k.close();return}try{Z.setImage("uPlate",k)}finally{k.close()}P=W,await Z.idle()},dispose:C}};var hj=x(()=>{yj();g();wj()});g();var p={width:2400,height:1028,pad:0},Yj={x:420,width:1560},Dj="(max-width: 960px)";var HE=0.5,JE=[0,1],KE=[Yj.x/p.width,Yj.width/p.width],mj=(E,H,$)=>{let j=E.querySelector("canvas"),J=E.querySelector("img"),B=E.querySelector("source[data-phone]");if(j===null||J===null||B===null)return;let{nextSibling:X,className:A}=j,V=j,_=E.querySelector("[data-plane='mid']"),Z=E.querySelector("[data-plane='near']"),M=window.matchMedia("(pointer: fine)").matches&&(Z!==null||_!==null),U=window.matchMedia(Dj),F=()=>({aspect:p.width/p.height,focusX:HE,targetX:U.matches?0.5:0.5,zoom:1}),D=new Set(B.srcset.split(",").map((K)=>new URL(K.trim().split(" ")[0]??"",document.baseURI).href)),T=()=>D.has(J.currentSrc)?KE:JE,L={width:0,height:0},C=()=>{if(L.width===0||L.height===0)return;let{span:K,center:R}=t(L.width,L.height,F()),[z,l]=T(),w=K[0]/l,i=(R[0]-z)/l,dj=w<1?Math.min(1,Math.max(0,(i-w/2)/(1-w))):0.5,gj=K[1]<1?(R[1]-K[1]/2)/(1-K[1]):0.5;E.style.setProperty("--plate-position",`${(dj*100).toFixed(2)}% ${(gj*100).toFixed(2)}%`)},P=new ResizeObserver(([K])=>{if(K===void 0)return;L={width:K.contentRect.width,height:K.contentRect.height},C()});P.observe(E),H.addEventListener("abort",()=>P.disconnect(),{once:!0}),J.addEventListener("load",C,{signal:H});let h=window.matchMedia("(prefers-reduced-motion: reduce)"),I=new URLSearchParams(window.location.search).get("reducedMotion")==="1",N={x:0,y:0},Q={x:0,y:0},O=0,S="",Y={tag:"reduced",visible:document.visibilityState==="visible"},m=()=>{if(O!==0)cancelAnimationFrame(O),O=0},y=()=>{if(m(),N.x=0,N.y=0,Q.x=0,Q.y=0,_!==null)_.style.removeProperty("transform");if(Z!==null)Z.style.removeProperty("transform")},v=()=>Math.abs(N.x-Q.x)>0.002||Math.abs(N.y-Q.y)>0.002,r=()=>{if(Y.tag==="reduced"||Y.tag==="disposed"||!Y.visible){O=0;return}if(Q.x+=(N.x-Q.x)*0.07,Q.y+=(N.y-Q.y)*0.07,_!==null)_.style.transform=`translate3d(${(-Q.x*6).toFixed(2)}px, ${(-Q.y*4).toFixed(2)}px, 0)`;if(Z!==null)Z.style.transform=`scale(1.06) translate3d(${(-Q.x*22).toFixed(2)}px, ${(-Q.y*12).toFixed(2)}px, 0)`;O=v()?requestAnimationFrame(r):0},d=()=>{if(M&&Y.tag!=="reduced"&&Y.tag!=="disposed"&&Y.visible&&v()){if(O===0)O=requestAnimationFrame(r)}else m()},c=()=>{E.classList.remove("is-live"),delete E.dataset.gpu},q=()=>{let K=V??document.createElement("canvas");if(V=null,K!==j)K.className=A,K.setAttribute("aria-hidden","true");if(!K.isConnected)if(X!==null&&X.parentNode===E)E.insertBefore(K,X);else E.append(K);return K},W=()=>{S=J.currentSrc;let K=S.endsWith(".avif");return{artPad:p.pad,plate:S,plateRect:T(),clean:K?$.cleanAvif:$.cleanWebp,data:$.data}},k=(K)=>{let R=q(),z=new AbortController;return(async()=>{try{if(await J.decode().catch(()=>{return}),z.signal.aborted||!await s()||z.signal.aborted){G({type:"GPU_FAILED",abort:z});return}let{createPlate:w}=await Promise.resolve().then(() => (hj(),fj)),i=await w(R,W(),F,z.signal);if(i===void 0||z.signal.aborted){i?.dispose(),G({type:"GPU_FAILED",abort:z});return}G({type:"GPU_READY",plate:i,abort:z})}catch{G({type:"GPU_FAILED",abort:z})}})(),{tag:"loading",visible:K,canvas:R,abort:z}},o=()=>{if(Y.tag!=="live")return;let{abort:K,plate:R}=Y,z=J.currentSrc,l=T(),w=Y.swap;Y.swap=(async()=>{if(await w,z===S||!J.complete||Y.tag!=="live"||Y.abort!==K)return;S=z,await R.setPlate(z,l)})().catch(()=>{G({type:"GPU_FAILED",abort:K})})},b=(K)=>{if(K.tag==="loading")K.abort.abort(),K.canvas.remove(),c();else if(K.tag==="live")K.abort.abort(),K.plate.dispose(),K.canvas.remove(),c()},G=(K)=>{if(Y.tag==="disposed"){if(K.type==="GPU_READY")K.plate.dispose();return}switch(K.type){case"DISPOSE":{y(),b(Y),Y={tag:"disposed"};return}case"REDUCED_MOTION":{if(K.reduced){if(Y.tag==="reduced")return;let R=Y.visible;y(),b(Y),c(),Y={tag:"reduced",visible:R};return}if(Y.tag!=="reduced")return;Y=k(Y.visible),d();return}case"VISIBILITY":{if(Y.visible===K.visible)return;if(Y={...Y,visible:K.visible},Y.tag==="live")if(K.visible)Y.plate.start();else Y.plate.stop();d();return}case"POINTER":{if(Y.tag==="reduced")return;N.x=K.x,N.y=K.y,d();return}case"GPU_READY":{if(Y.tag!=="loading"||Y.abort!==K.abort){K.plate.dispose();return}if(Y={tag:"live",visible:Y.visible,canvas:Y.canvas,plate:K.plate,abort:K.abort,swap:Promise.resolve()},E.classList.add("is-live"),E.dataset.gpu=K.plate.backend,Y.visible)K.plate.start();o();return}case"GPU_FAILED":{if((Y.tag==="loading"||Y.tag==="live")&&Y.abort===K.abort){let R=Y.visible;b(Y),Y={tag:"still",visible:R}}return}case"STILL_LOAD":{o();return}case"SURFACE":{if(Y.tag==="live")Y.plate.setActive(K.active);return}}},Ej=!0,Oj=()=>{G({type:"VISIBILITY",visible:Ej&&document.visibilityState==="visible"})},Bj=new IntersectionObserver(([K])=>{Ej=K?.isIntersecting??!1,Oj()});if(Bj.observe(E),H.addEventListener("abort",()=>Bj.disconnect(),{once:!0}),document.addEventListener("visibilitychange",Oj,{signal:H}),J.addEventListener("load",()=>G({type:"STILL_LOAD"}),{signal:H}),document.addEventListener("flamme:surface",(K)=>G({type:"SURFACE",active:K instanceof CustomEvent&&typeof K.detail==="string"}),{signal:H}),M)window.addEventListener("pointermove",(K)=>G({type:"POINTER",x:K.clientX/window.innerWidth*2-1,y:K.clientY/window.innerHeight*2-1}),{passive:!0,signal:H});if(h.addEventListener("change",(K)=>G({type:"REDUCED_MOTION",reduced:K.matches||I}),{signal:H}),H.addEventListener("abort",()=>G({type:"DISPOSE"}),{once:!0}),h.matches||I){V=null,j.remove(),c();return}Y=k(Ej&&document.visibilityState==="visible")};var vj=document.querySelector("[data-plate]");if(vj!==null){let E=new AbortController;window.addEventListener("pagehide",()=>E.abort(),{once:!0}),mj(vj,E.signal,{cleanAvif:"./assets/clean.avif",cleanWebp:"./assets/clean.webp",data:"./assets/data.webp"})}
