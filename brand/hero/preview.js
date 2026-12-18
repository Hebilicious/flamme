var dj=Object.defineProperty;var Qj=(E,H)=>{for(var $ in H)dj(E,$,{get:H[$],enumerable:!0,configurable:!0,set:(j)=>H[$]=()=>j})};var w=(E,H)=>()=>(E&&(H=E(E=0)),H);var Oj,c,f,gj=(E)=>typeof E==="object"&&E!==null&&typeof Reflect.get(E,"requestAdapter")==="function"&&typeof Reflect.get(E,"getPreferredCanvasFormat")==="function",Ej=()=>{let E=Reflect.get(navigator,"gpu");return gj(E)?E:void 0},pj=async(E)=>{let H=E.createTexture({size:[1,1],format:"rgba8unorm",usage:f.renderAttachment|f.copySrc}),$=E.createBuffer({size:4,usage:c.mapRead|c.copyDst}),j=E.createCommandEncoder();j.beginRenderPass({colorAttachments:[{view:H.createView(),loadOp:"clear",clearValue:[1,0.5,0,1],storeOp:"store"}]}).end(),j.copyTextureToBuffer({texture:H},{buffer:$,bytesPerRow:256},[1,1]),E.queue.submit([j.finish()]);let K=await $.mapAsync(1).then(()=>Array.from(new Uint8Array($.getMappedRange())),()=>[]);return H.destroy(),$.destroy(),K[0]===255&&K[1]===128&&K[2]===0&&K[3]===255},Bj=async()=>{let E=Ej();if(E===void 0)return;let H=await E.requestAdapter({powerPreference:"low-power"}).catch(()=>null);if(H===null||H.info.isFallbackAdapter||Oj.test(H.info.description))return;return H.requestDevice().catch(()=>{return})},jj,Ij,Nj=async()=>{let E=await Bj();if(E===void 0)return!1;if(await pj(E))return jj=E,!0;return E.destroy(),!1},Xj=async()=>{if(!await(Ij??=Nj()))return;let E=jj;return jj=void 0,E??Bj()},e=()=>{let E=document.createElement("canvas").getContext("webgl2");if(E===null)return;let H=E.getExtension("WEBGL_debug_renderer_info"),$=String(E.getParameter(H===null?E.RENDERER:H.UNMASKED_RENDERER_WEBGL));return E.getExtension("WEBGL_lose_context")?.loseContext(),$},uj=()=>new Promise((E)=>{if(typeof Worker==="undefined"||typeof OffscreenCanvas==="undefined"){E(e());return}let H=URL.createObjectURL(new Blob([`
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
`],{type:"text/javascript"})),$=new Worker(H),j=(K)=>{URL.revokeObjectURL(H),E(K)};$.addEventListener("message",(K)=>j(typeof K.data==="string"?K.data:e())),$.addEventListener("error",()=>j(e()))}),cj,Hj=()=>cj??=uj().then((E)=>E!==void 0&&!Oj.test(E)),n=async()=>await(Ij??=Nj())||await Hj(),qj=(E)=>{let H=Reflect.get(globalThis,"scheduler"),$=typeof H==="object"&&H!==null?Reflect.get(H,"postTask"):void 0;if(typeof $==="function")return Promise.resolve(Reflect.apply($,H,[()=>{return},{delay:E}])).then(()=>{return});return new Promise((j)=>setTimeout(j,E))};var g=w(()=>{Oj=/swiftshader|llvmpipe|softpipe|software/i,c={mapRead:1,copyDst:8,uniform:64},f={copySrc:1,copyDst:2,textureBinding:4,renderAttachment:16}});var Vj=(E,H)=>Math.min(1-H/2,Math.max(H/2,E)),r=(E,H,$)=>{let j=E/H,K=j>$.aspect?[1,$.aspect/j]:[j/$.aspect,1];K[0]/=$.zoom,K[1]/=$.zoom;let O=Vj($.focusX-($.targetX-0.5)*K[0],K[0]);return{span:K,center:[O,Vj(0.5,K[1])]}};var Mj=`#version 300 es
in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`,Fj=(E)=>["#version 300 es","precision highp float;",...E.textures.map((H)=>`uniform sampler2D ${H.name};`),...Object.entries(E.uniforms).map(([H,$])=>`uniform ${$} ${H};`),"in vec2 vUv;","out vec4 outColor;","float atan2(float y, float x) { return atan(y, x); }",E.body].join(`
`);var Lj=(E,H,$)=>{let j=E.createShader(H);if(j===null)throw new Error("WebGL cannot create a shader.");return E.shaderSource(j,$),E.compileShader(j),j},Dj=(E,H,$)=>{let j=E.getContext("webgl2",{alpha:$.alpha,premultipliedAlpha:!0,antialias:!1,powerPreference:"high-performance"});if(j===null)throw new Error("WebGL 2 is not available.");j.getExtension("KHR_parallel_shader_compile");let K=j.createProgram();j.attachShader(K,Lj(j,j.VERTEX_SHADER,Mj)),j.attachShader(K,Lj(j,j.FRAGMENT_SHADER,Fj(H))),j.bindAttribLocation(K,0,"aPosition"),j.linkProgram(K),j.bindBuffer(j.ARRAY_BUFFER,j.createBuffer()),j.bufferData(j.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),j.STATIC_DRAW),j.enableVertexAttribArray(0),j.vertexAttribPointer(0,2,j.FLOAT,!1,0,0);let O=new Map(H.textures.map((_,Z)=>{let L=j.createTexture();return j.activeTexture(j.TEXTURE0+Z),j.bindTexture(j.TEXTURE_2D,L),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_WRAP_S,j.CLAMP_TO_EDGE),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_WRAP_T,j.CLAMP_TO_EDGE),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_MAG_FILTER,j.LINEAR),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_MIN_FILTER,_.mipmaps?j.LINEAR_MIPMAP_LINEAR:j.LINEAR),[_.name,{handle:L,unit:Z,mipmaps:_.mipmaps}]})),B=(_)=>{let Z=O.get(_);if(Z===void 0)throw new Error(`Shader has no texture "${_}".`);return j.activeTexture(j.TEXTURE0+Z.unit),j.bindTexture(j.TEXTURE_2D,Z.handle),Z},A,q=()=>{if(A!==void 0)return A;if(j.getProgramParameter(K,j.LINK_STATUS)!==!0)throw new Error(j.getProgramInfoLog(K)??"WebGL program failed to link.");j.useProgram(K);for(let[_,{name:Z}]of H.textures.entries())j.uniform1i(j.getUniformLocation(K,Z),_);return A=new Map(Object.keys(H.uniforms).map((_)=>[_,j.getUniformLocation(K,_)])),A};return{backend:"webgl2",setImage:(_,Z)=>{let L=B(_);if(j.texImage2D(j.TEXTURE_2D,0,j.RGBA,j.RGBA,j.UNSIGNED_BYTE,Z),L.mipmaps)j.generateMipmap(j.TEXTURE_2D)},draw:(_)=>{let Z=q();j.viewport(0,0,E.width,E.height);for(let[L,W]of Object.entries(_)){let D=Z.get(L);if(D===void 0||D===null)continue;if(typeof W==="number")j.uniform1f(D,W);else j.uniform2f(D,W[0],W[1])}j.drawArrays(j.TRIANGLES,0,3)},idle:async()=>{let _=j.fenceSync(j.SYNC_GPU_COMMANDS_COMPLETE,0);if(_===null)return;j.flush();let Z=async()=>{if(j.isContextLost()||j.getSyncParameter(_,j.SYNC_STATUS)===j.SIGNALED)return;await qj(4),await Z()};await Z(),j.deleteSync(_)},destroy:()=>{j.getExtension("WEBGL_lose_context")?.loseContext()}}};var kj=w(()=>{g()});var zj,s,u=(E)=>{let H=zj[E];if(H===void 0)throw new Error(`Unsupported shader type "${E}".`);return H},oj=(E,H,$)=>{let j=$.split(",").map((B)=>B.trim().split(/\s+/)).filter((B)=>B.length===2),K=j.map(([B,A])=>`${A}_: ${u(B)}`).join(", "),O=j.map(([,B])=>`
  var ${B} = ${B}_;`).join("");return`fn ${H}(${K}) -> ${u(E)} {${O}`},lj=(E)=>{let H=E.body.lastIndexOf("void main() {"),$=E.body.lastIndexOf("}");if(H<0||$<H)throw new Error("Shader body must end with void main().");let j=`${E.body.slice(0,H)}fn shade(vUv: vec2f) -> vec4f {
  var outColor: vec4f;${E.body.slice(H+13,$)}  return outColor;
}
`,K=Object.keys(E.uniforms),O=new RegExp(`(?<![.\\w])(${K.join("|")})\\b`,"g"),B=j.replace(new RegExp(`^(${s}) (\\w+)\\(([^)]*)\\) \\{$`,"gm"),(A,q,_,Z)=>oj(q,_,Z)).replace(new RegExp(`^const (${s}) (\\w+) =`,"gm"),(A,q,_)=>`const ${_}: ${u(q)} =`).replace(new RegExp(`\\b(${s}) (\\w+) =`,"g"),(A,q,_)=>`var ${_}: ${u(q)} =`).replace(new RegExp(`\\b(${s})\\(`,"g"),(A,q)=>`${u(q)}(`).replace(/\btextureLod\((\w+), /g,"textureSampleLevel($1, $1Sampler, ").replace(/\btexture\((\w+), /g,"textureSample($1, $1Sampler, ");return K.length===0?B:B.replace(O,"u.$1")},$j=(E)=>Object.keys(E.uniforms),Wj=(E)=>{let H=$j(E),$=H.length===0?"":`struct Uniforms {
${H.map((K)=>`  @align(16) ${K}: ${u(E.uniforms[K]??"")},`).join(`
`)}
}
@group(0) @binding(0) var<uniform> u: Uniforms;
`,j=E.textures.map((K,O)=>`@group(0) @binding(${1+O*2}) var ${K.name}: texture_2d<f32>;
@group(0) @binding(${2+O*2}) var ${K.name}Sampler: sampler;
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

${lj(E)}
@fragment
fn fragmentMain(input: Varyings) -> @location(0) vec4f {
  return shade(input.uv);
}
`};var Cj=w(()=>{zj={float:"f32",vec2:"vec2f",vec3:"vec3f",vec4:"vec4f",int:"i32"},s=Object.keys(zj).join("|")});var Uj={};Qj(Uj,{createWebgpuPass:()=>tj});var Yj="rgba8unorm",ij=`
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
`,nj=(E,H)=>Math.floor(Math.log2(Math.max(E,H)))+1,rj=(E)=>typeof E==="object"&&E!==null&&typeof Reflect.get(E,"configure")==="function"&&typeof Reflect.get(E,"getCurrentTexture")==="function",sj=async(E)=>{let H=E.createShaderModule({code:ij}),$=await E.createRenderPipelineAsync({layout:"auto",vertex:{module:H,entryPoint:"vertexMain"},fragment:{module:H,entryPoint:"fragmentMain",targets:[{format:Yj}]}}),j=E.createSampler({minFilter:"linear",magFilter:"linear"});return(K)=>{let O=E.createCommandEncoder();for(let B=1;B<K.mipLevelCount;B++){let A=E.createBindGroup({layout:$.getBindGroupLayout(0),entries:[{binding:0,resource:K.createView({baseMipLevel:B-1,mipLevelCount:1})},{binding:1,resource:j}]}),q=O.beginRenderPass({colorAttachments:[{view:K.createView({baseMipLevel:B,mipLevelCount:1}),loadOp:"clear",storeOp:"store"}]});q.setPipeline($),q.setBindGroup(0,A),q.draw(3),q.end()}E.queue.submit([O.finish()])}},tj=async(E,H,$,j)=>{let K=Ej();if(K===void 0)throw new Error("WebGPU is not available.");let{queue:O}=j,B=K.getPreferredCanvasFormat(),A=j.createShaderModule({code:Wj(H)}),[q,_]=await Promise.all([j.createRenderPipelineAsync({layout:"auto",vertex:{module:A,entryPoint:"vertexMain"},fragment:{module:A,entryPoint:"fragmentMain",targets:[{format:B}]}}),H.textures.some((Q)=>Q.mipmaps)?sj(j):()=>{}]),Z=$j(H),L=new Float32Array(Math.max(1,Z.length)*4),W=j.createBuffer({size:L.byteLength,usage:c.uniform|c.copyDst}),D=j.createSampler({minFilter:"linear",magFilter:"linear",mipmapFilter:"linear"}),V=j.createTexture({size:[1,1],format:Yj,usage:f.textureBinding}),C=new Map(H.textures.map((Q)=>[Q.name,{mipmaps:Q.mipmaps,texture:V}])),U,T=E.getContext("webgpu");if(!rj(T))throw new Error("Canvas has no WebGPU context.");T.configure({device:j,format:B,alphaMode:$.alpha?"premultiplied":"opaque"});let S=(Q,X,I)=>{let J=C.get(Q);if(J===void 0)throw new Error(`Shader has no texture "${Q}".`);if(J.texture!==V&&J.texture.width===X&&J.texture.height===I)return J.texture;if(J.texture!==V)J.texture.destroy();return J.texture=j.createTexture({size:[X,I],format:Yj,mipLevelCount:J.mipmaps?nj(X,I):1,usage:f.textureBinding|f.copyDst|f.renderAttachment}),U=void 0,J.texture},G=()=>U??=j.createBindGroup({layout:q.getBindGroupLayout(0),entries:[...Z.length===0?[]:[{binding:0,resource:{buffer:W}}],...H.textures.flatMap((Q,X)=>[{binding:1+X*2,resource:(C.get(Q.name)?.texture??V).createView()},{binding:2+X*2,resource:D}])]});return{backend:"webgpu",setImage:(Q,X)=>{let I=S(Q,X.width,X.height);if(O.copyExternalImageToTexture({source:X},{texture:I},[X.width,X.height]),I.mipLevelCount>1)_(I)},draw:(Q)=>{for(let[J,h]of Z.entries()){let R=Q[h];if(R===void 0)continue;if(typeof R==="number")L[J*4]=R;else L.set(R,J*4)}O.writeBuffer(W,0,L);let X=j.createCommandEncoder(),I=X.beginRenderPass({colorAttachments:[{view:T.getCurrentTexture().createView(),loadOp:"clear",clearValue:[0,0,0,0],storeOp:"store"}]});I.setPipeline(q),I.setBindGroup(0,G()),I.draw(3),I.end(),O.submit([X.finish()])},idle:()=>O.onSubmittedWorkDone(),destroy:()=>{T.unconfigure(),j.destroy()}}};var Tj=w(()=>{g();Cj()});var Gj=async(E,H,$)=>{let j=await Xj();if(j!==void 0){let{createWebgpuPass:K}=await Promise.resolve().then(() => (Tj(),Uj)),O=await K(E,H,$,j).catch(()=>{return});if(O!==void 0)return O;j.destroy()}if(!await Hj())return;return Dj(E,H,$)};var Rj=w(()=>{g();kj()});var Sj;var Pj=w(()=>{Sj={uniforms:{uResolution:"vec2",uSpan:"vec2",uCenter:"vec2",uCamera:"vec2",uLight:"vec2",uTime:"float",uReveal:"float",uFocus:"float",uActive:"float",uImageSize:"vec2",uArtPad:"float",uPlateRect:"vec2"},textures:[{name:"uPlate",mipmaps:!0},{name:"uClean",mipmaps:!1},{name:"uData",mipmaps:!1}],body:`const float ASPECT = 2400.0 / 1028.0;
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
`}});var bj={};Qj(bj,{createPlate:()=>ej});var aj=0.52,yj=(...E)=>{for(let H of E)H?.close()},t=(E)=>E.status==="fulfilled"?E.value:void 0,a=async(E,H)=>{let $=await fetch(E,{signal:H});if(!$.ok)throw new Error(`${E}: ${$.status}`);let j=await $.blob();if(H.aborted)throw new Error("Aborted");return createImageBitmap(j,{premultiplyAlpha:"none"})},ej=async(E,H,$,j)=>{if(j.aborted||!await n()||j.aborted)return;let K=1,O=()=>{let N=Math.min(window.devicePixelRatio,1.75)*K,k=Math.max(1,Math.round(E.clientWidth*N)),F=Math.max(1,Math.round(E.clientHeight*N));if(E.width!==k||E.height!==F)E.width=k,E.height=F};O();let[B,A,q,_]=await Promise.allSettled([Gj(E,Sj,{alpha:!1}),a(H.plate,j),a(H.clean,j),a(H.data,j)]),Z=t(B),L=t(A),W=t(q),D=t(_);if(j.aborted||Z===void 0||L===void 0||W===void 0||D===void 0){yj(L,W,D),Z?.destroy();return}let V="uploading",C=0,U=()=>V==="disposed"||j.aborted,T=()=>{if(V==="disposed")return;V="disposed",cancelAnimationFrame(C),C=0,Z.destroy()};j.addEventListener("abort",T,{once:!0});let S=H.plateRect,G=[D.width,D.height],Q=[["uClean",W],["uData",D],["uPlate",L]],X=async()=>{let N=Q.shift();if(N===void 0)return!U();let[k,F]=N;if(U())return F.close(),!1;try{Z.setImage(k,F)}finally{F.close()}if(await Z.idle(),U())return!1;return X()};try{if(!await X()||U()){T();return}}catch{T();return}finally{yj(...Q.map((N)=>N[1])),Q.length=0}V="paused";let I={x:0,y:0,active:0},J={x:0,y:0,active:0},h=performance.now(),R=0,m=0,P=0,y=(N={})=>{if(V==="disposed")return;O();let{span:k,center:F}=r(E.width,E.height,$()),z=(performance.now()-h)/1000,b=N.time??z,l=N.camera??[J.x+Math.sin(b*0.29)*0.2,J.y+Math.cos(b*0.21)*0.1];Z.draw({uResolution:[E.width,E.height],uSpan:k,uCenter:F,uCamera:l,uLight:[J.x*1.4,-J.y*1.4+0.35],uTime:b,uReveal:N.reveal??Math.min(1,z/2.2),uFocus:aj,uActive:J.active,uImageSize:G,uArtPad:H.artPad,uPlateRect:S})},v=(N)=>{let k=P===0?0:N-P;if(P=N,k===0||k>250)return;if(m+=k,R+=1,R<8)return;let F=m/R;if(R=0,m=0,F>26)K=Math.max(0.45,K*0.8);else if(F<18)K=Math.min(1,K/0.8)},o=(N)=>{if(V!=="running")return;if(v(N),J.x+=(I.x-J.x)*0.05,J.y+=(I.y-J.y)*0.05,J.active+=(I.active-J.active)*0.06,y(),V==="running")C=requestAnimationFrame(o)};if(window.matchMedia("(pointer: fine)").matches)window.addEventListener("pointermove",(N)=>{I.x=N.clientX/window.innerWidth*2-1,I.y=N.clientY/window.innerHeight*2-1,I.active=1},{passive:!0,signal:j}),document.addEventListener("pointerleave",()=>{I.active=0},{signal:j});return y({reveal:0}),{backend:Z.backend,render:y,start:()=>{if(V!=="paused")return;V="running",P=0,C=requestAnimationFrame(o)},stop:()=>{if(V!=="running")return;V="paused",cancelAnimationFrame(C),C=0},setActive:(N)=>{I.active=N?1:0},setPlate:async(N,k)=>{if(U())return;let F=await a(N,j);if(U()){F.close();return}try{Z.setImage("uPlate",F)}finally{F.close()}S=k,await Z.idle()},dispose:T}};var xj=w(()=>{Rj();g();Pj()});g();var p={width:2400,height:1028,pad:0},Jj={x:420,width:1560},Aj="(max-width: 960px)";var jE=0.5,EE=[0,1],HE=[Jj.x/p.width,Jj.width/p.width],wj=(E,H,$)=>{let j=E.querySelector("canvas"),K=E.querySelector("img"),O=E.querySelector("source[data-phone]");if(j===null||K===null||O===null)return;let B=j.nextSibling,A=E.querySelector("[data-plane='mid']"),q=E.querySelector("[data-plane='near']"),_=window.matchMedia("(pointer: fine)").matches&&(q!==null||A!==null),Z=window.matchMedia(Aj),L=()=>({aspect:p.width/p.height,focusX:jE,targetX:Z.matches?0.5:0.5,zoom:1}),W=new Set(O.srcset.split(",").map((Y)=>new URL(Y.trim().split(" ")[0]??"",document.baseURI).href)),D=()=>W.has(K.currentSrc)?HE:EE,V={width:0,height:0},C=()=>{if(V.width===0||V.height===0)return;let{span:Y,center:M}=r(V.width,V.height,L()),[i,d]=D(),x=Y[0]/d,hj=(M[0]-i)/d,mj=x<1?Math.min(1,Math.max(0,(hj-x/2)/(1-x))):0.5,vj=Y[1]<1?(M[1]-Y[1]/2)/(1-Y[1]):0.5;E.style.setProperty("--plate-position",`${(mj*100).toFixed(2)}% ${(vj*100).toFixed(2)}%`)},U=new ResizeObserver(([Y])=>{if(Y===void 0)return;V={width:Y.contentRect.width,height:Y.contentRect.height},C()});U.observe(E),H.addEventListener("abort",()=>U.disconnect(),{once:!0}),K.addEventListener("load",C,{signal:H});let T=window.matchMedia("(prefers-reduced-motion: reduce)"),S=new URLSearchParams(window.location.search).get("reducedMotion")==="1",G={x:0,y:0},Q={x:0,y:0},X=0,I="",J={tag:"reduced",visible:document.visibilityState==="visible"},h=()=>{if(X!==0)cancelAnimationFrame(X),X=0},R=()=>{if(h(),G.x=0,G.y=0,Q.x=0,Q.y=0,A!==null)A.style.removeProperty("transform");if(q!==null)q.style.removeProperty("transform")},m=()=>Math.abs(G.x-Q.x)>0.002||Math.abs(G.y-Q.y)>0.002,P=()=>{if(J.tag==="reduced"||J.tag==="disposed"||!J.visible){X=0;return}if(Q.x+=(G.x-Q.x)*0.07,Q.y+=(G.y-Q.y)*0.07,A!==null)A.style.transform=`translate3d(${(-Q.x*6).toFixed(2)}px, ${(-Q.y*4).toFixed(2)}px, 0)`;if(q!==null)q.style.transform=`scale(1.06) translate3d(${(-Q.x*22).toFixed(2)}px, ${(-Q.y*12).toFixed(2)}px, 0)`;X=m()?requestAnimationFrame(P):0},y=()=>{if(_&&J.tag!=="reduced"&&J.tag!=="disposed"&&J.visible&&m()){if(X===0)X=requestAnimationFrame(P)}else h()},v=()=>{j.remove(),E.classList.remove("is-live"),delete E.dataset.gpu},o=()=>{if(j.isConnected)return;if(B!==null&&B.parentNode===E)E.insertBefore(j,B);else E.append(j)},Zj=()=>{I=K.currentSrc;let Y=I.endsWith(".avif");return{artPad:p.pad,plate:I,plateRect:D(),clean:Y?$.cleanAvif:$.cleanWebp,data:$.data}},N=(Y)=>{o();let M=new AbortController;return(async()=>{try{if(await K.decode().catch(()=>{return}),M.signal.aborted||!await n()||M.signal.aborted){z({type:"GPU_FAILED",abort:M});return}let{createPlate:d}=await Promise.resolve().then(() => (xj(),bj)),x=await d(j,Zj(),L,M.signal);if(x===void 0||M.signal.aborted){x?.dispose(),z({type:"GPU_FAILED",abort:M});return}z({type:"GPU_READY",plate:x,abort:M})}catch{z({type:"GPU_FAILED",abort:M})}})(),{tag:"loading",visible:Y,abort:M}},k=()=>{if(J.tag!=="live")return;let Y=J,M=K.currentSrc,i=D(),d=Y.swap;Y.swap=(async()=>{if(await d,M===I||!K.complete||J!==Y)return;I=M,await Y.plate.setPlate(M,i)})().catch(()=>{z({type:"GPU_FAILED",abort:Y.abort})})},F=(Y)=>{if(Y.tag==="loading")Y.abort.abort(),v();else if(Y.tag==="live")Y.abort.abort(),Y.plate.dispose(),v()},z=(Y)=>{if(J.tag==="disposed"){if(Y.type==="GPU_READY")Y.plate.dispose();return}switch(Y.type){case"DISPOSE":{R(),F(J),J={tag:"disposed"};return}case"REDUCED_MOTION":{if(Y.reduced){if(J.tag==="reduced")return;let M=J.visible;R(),F(J),v(),J={tag:"reduced",visible:M};return}if(J.tag!=="reduced")return;J=N(J.visible),y();return}case"VISIBILITY":{if(J.visible===Y.visible)return;if(J={...J,visible:Y.visible},J.tag==="live")if(Y.visible)J.plate.start();else J.plate.stop();y();return}case"POINTER":{if(J.tag==="reduced")return;G.x=Y.x,G.y=Y.y,y();return}case"GPU_READY":{if(J.tag!=="loading"||J.abort!==Y.abort){Y.plate.dispose();return}if(J={tag:"live",visible:J.visible,plate:Y.plate,abort:Y.abort,swap:Promise.resolve()},E.classList.add("is-live"),E.dataset.gpu=Y.plate.backend,J.visible)Y.plate.start();k();return}case"GPU_FAILED":{if((J.tag==="loading"||J.tag==="live")&&J.abort===Y.abort){let M=J.visible;F(J),J={tag:"still",visible:M}}return}case"STILL_LOAD":{k();return}case"SURFACE":{if(J.tag==="live")J.plate.setActive(Y.active);return}}},b=!0,l=()=>{z({type:"VISIBILITY",visible:b&&document.visibilityState==="visible"})},_j=new IntersectionObserver(([Y])=>{b=Y?.isIntersecting??!1,l()});if(_j.observe(E),H.addEventListener("abort",()=>_j.disconnect(),{once:!0}),document.addEventListener("visibilitychange",l,{signal:H}),K.addEventListener("load",()=>z({type:"STILL_LOAD"}),{signal:H}),document.addEventListener("flamme:surface",(Y)=>z({type:"SURFACE",active:Y instanceof CustomEvent&&typeof Y.detail==="string"}),{signal:H}),_)window.addEventListener("pointermove",(Y)=>z({type:"POINTER",x:Y.clientX/window.innerWidth*2-1,y:Y.clientY/window.innerHeight*2-1}),{passive:!0,signal:H});if(T.addEventListener("change",(Y)=>z({type:"REDUCED_MOTION",reduced:Y.matches||S}),{signal:H}),H.addEventListener("abort",()=>z({type:"DISPOSE"}),{once:!0}),T.matches||S){v();return}J=N(b&&document.visibilityState==="visible")};var fj=document.querySelector("[data-plate]");if(fj!==null){let E=new AbortController;window.addEventListener("pagehide",()=>E.abort(),{once:!0}),wj(fj,E.signal,{cleanAvif:"./assets/clean.avif",cleanWebp:"./assets/clean.webp",data:"./assets/data.webp"})}
