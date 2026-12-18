var Pj=Object.defineProperty;var Jj=(E,H)=>{for(var K in H)Pj(E,K,{get:H[K],enumerable:!0,configurable:!0,set:(j)=>H[K]=()=>j})};var x=(E,H)=>()=>(E&&(H=E(E=0)),H);var Kj,g,w,yj=(E)=>typeof E==="object"&&E!==null&&typeof Reflect.get(E,"requestAdapter")==="function"&&typeof Reflect.get(E,"getPreferredCanvasFormat")==="function",s=()=>{let E=Reflect.get(navigator,"gpu");return yj(E)?E:void 0},bj=async(E)=>{let H=E.createTexture({size:[1,1],format:"rgba8unorm",usage:w.renderAttachment|w.copySrc}),K=E.createBuffer({size:4,usage:g.mapRead|g.copyDst}),j=E.createCommandEncoder();j.beginRenderPass({colorAttachments:[{view:H.createView(),loadOp:"clear",clearValue:[1,0.5,0,1],storeOp:"store"}]}).end(),j.copyTextureToBuffer({texture:H},{buffer:K,bytesPerRow:256},[1,1]),E.queue.submit([j.finish()]);let J=await K.mapAsync(1).then(()=>Array.from(new Uint8Array(K.getMappedRange())),()=>[]);return H.destroy(),K.destroy(),J[0]===255&&J[1]===128&&J[2]===0&&J[3]===255},$j=async()=>{let E=s();if(E===void 0)return;let H=await E.requestAdapter({powerPreference:"low-power"}).catch(()=>null);if(H===null||H.info.isFallbackAdapter||Kj.test(H.info.description))return;return H.requestDevice().catch(()=>{return})},t,Yj,Zj=async()=>{let E=await $j();if(E===void 0)return!1;if(await bj(E))return t=E,!0;return E.destroy(),!1},_j=async()=>{if(!await(Yj??=Zj()))return;let E=t;return t=void 0,E??$j()},r=()=>{let E=document.createElement("canvas").getContext("webgl2");if(E===null)return;let H=E.getExtension("WEBGL_debug_renderer_info"),K=String(E.getParameter(H===null?E.RENDERER:H.UNMASKED_RENDERER_WEBGL));return E.getExtension("WEBGL_lose_context")?.loseContext(),K},xj=()=>new Promise((E)=>{if(typeof Worker==="undefined"||typeof OffscreenCanvas==="undefined"){E(r());return}let H=URL.createObjectURL(new Blob([`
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
`],{type:"text/javascript"})),K=new Worker(H),j=(J)=>{URL.revokeObjectURL(H),E(J)};K.addEventListener("message",(J)=>j(typeof J.data==="string"?J.data:r())),K.addEventListener("error",()=>j(r()))}),wj,a=()=>wj??=xj().then((E)=>E!==void 0&&!Kj.test(E)),d=async()=>await(Yj??=Zj())||await a(),Qj=(E)=>{let H=Reflect.get(globalThis,"scheduler"),K=typeof H==="object"&&H!==null?Reflect.get(H,"postTask"):void 0;if(typeof K==="function")return Promise.resolve(Reflect.apply(K,H,[()=>{return},{delay:E}])).then(()=>{return});return new Promise((j)=>setTimeout(j,E))};var h=x(()=>{Kj=/swiftshader|llvmpipe|softpipe|software/i,g={mapRead:1,copyDst:8,uniform:64},w={copySrc:1,copyDst:2,textureBinding:4,renderAttachment:16}});var Nj=(E,H)=>Math.min(1-H/2,Math.max(H/2,E)),c=(E,H,K)=>{let j=E/H,J=j>K.aspect?[1,K.aspect/j]:[j/K.aspect,1];J[0]/=K.zoom,J[1]/=K.zoom;let N=Nj(K.focusX-(K.targetX-0.5)*J[0],J[0]);return{span:J,center:[N,Nj(0.5,J[1])]}};var Oj=`#version 300 es
in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`,qj=(E)=>["#version 300 es","precision highp float;",...E.textures.map((H)=>`uniform sampler2D ${H.name};`),...Object.entries(E.uniforms).map(([H,K])=>`uniform ${K} ${H};`),"in vec2 vUv;","out vec4 outColor;","float atan2(float y, float x) { return atan(y, x); }",E.body].join(`
`);var Ij=(E,H,K)=>{let j=E.createShader(H);if(j===null)throw new Error("WebGL cannot create a shader.");return E.shaderSource(j,K),E.compileShader(j),j},Xj=(E,H,K)=>{let j=E.getContext("webgl2",{alpha:K.alpha,premultipliedAlpha:!0,antialias:!1,powerPreference:"high-performance"});if(j===null)throw new Error("WebGL 2 is not available.");j.getExtension("KHR_parallel_shader_compile");let J=j.createProgram();j.attachShader(J,Ij(j,j.VERTEX_SHADER,Oj)),j.attachShader(J,Ij(j,j.FRAGMENT_SHADER,qj(H))),j.bindAttribLocation(J,0,"aPosition"),j.linkProgram(J),j.bindBuffer(j.ARRAY_BUFFER,j.createBuffer()),j.bufferData(j.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),j.STATIC_DRAW),j.enableVertexAttribArray(0),j.vertexAttribPointer(0,2,j.FLOAT,!1,0,0);let N=new Map(H.textures.map((Y,Z)=>{let B=j.createTexture();return j.activeTexture(j.TEXTURE0+Z),j.bindTexture(j.TEXTURE_2D,B),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_WRAP_S,j.CLAMP_TO_EDGE),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_WRAP_T,j.CLAMP_TO_EDGE),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_MAG_FILTER,j.LINEAR),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_MIN_FILTER,Y.mipmaps?j.LINEAR_MIPMAP_LINEAR:j.LINEAR),[Y.name,{handle:B,unit:Z,mipmaps:Y.mipmaps}]})),$=(Y)=>{let Z=N.get(Y);if(Z===void 0)throw new Error(`Shader has no texture "${Y}".`);return j.activeTexture(j.TEXTURE0+Z.unit),j.bindTexture(j.TEXTURE_2D,Z.handle),Z},q,I=()=>{if(q!==void 0)return q;if(j.getProgramParameter(J,j.LINK_STATUS)!==!0)throw new Error(j.getProgramInfoLog(J)??"WebGL program failed to link.");j.useProgram(J);for(let[Y,{name:Z}]of H.textures.entries())j.uniform1i(j.getUniformLocation(J,Z),Y);return q=new Map(Object.keys(H.uniforms).map((Y)=>[Y,j.getUniformLocation(J,Y)])),q};return{backend:"webgl2",setImage:(Y,Z)=>{let B=$(Y);if(j.texImage2D(j.TEXTURE_2D,0,j.RGBA,j.RGBA,j.UNSIGNED_BYTE,Z),B.mipmaps)j.generateMipmap(j.TEXTURE_2D)},draw:(Y)=>{let Z=I();j.viewport(0,0,E.width,E.height);for(let[B,M]of Object.entries(Y)){let k=Z.get(B);if(k===void 0||k===null)continue;if(typeof M==="number")j.uniform1f(k,M);else j.uniform2f(k,M[0],M[1])}j.drawArrays(j.TRIANGLES,0,3)},idle:async()=>{let Y=j.fenceSync(j.SYNC_GPU_COMMANDS_COMPLETE,0);if(Y===null)return;j.flush();let Z=async()=>{if(j.isContextLost()||j.getSyncParameter(Y,j.SYNC_STATUS)===j.SIGNALED)return;await Qj(4),await Z()};await Z(),j.deleteSync(Y)},destroy:()=>{j.getExtension("WEBGL_lose_context")?.loseContext()}}};var Bj=x(()=>{h()});var Dj,p,m=(E)=>{let H=Dj[E];if(H===void 0)throw new Error(`Unsupported shader type "${E}".`);return H},fj=(E,H,K)=>{let j=K.split(",").map(($)=>$.trim().split(/\s+/)).filter(($)=>$.length===2),J=j.map(([$,q])=>`${q}_: ${m($)}`).join(", "),N=j.map(([,$])=>`
  var ${$} = ${$}_;`).join("");return`fn ${H}(${J}) -> ${m(E)} {${N}`},hj=(E)=>{let H=E.body.lastIndexOf("void main() {"),K=E.body.lastIndexOf("}");if(H<0||K<H)throw new Error("Shader body must end with void main().");let j=`${E.body.slice(0,H)}fn shade(vUv: vec2f) -> vec4f {
  var outColor: vec4f;${E.body.slice(H+13,K)}  return outColor;
}
`,J=Object.keys(E.uniforms),N=new RegExp(`(?<![.\\w])(${J.join("|")})\\b`,"g"),$=j.replace(new RegExp(`^(${p}) (\\w+)\\(([^)]*)\\) \\{$`,"gm"),(q,I,Y,Z)=>fj(I,Y,Z)).replace(new RegExp(`^const (${p}) (\\w+) =`,"gm"),(q,I,Y)=>`const ${Y}: ${m(I)} =`).replace(new RegExp(`\\b(${p}) (\\w+) =`,"g"),(q,I,Y)=>`var ${Y}: ${m(I)} =`).replace(new RegExp(`\\b(${p})\\(`,"g"),(q,I)=>`${m(I)}(`).replace(/\btextureLod\((\w+), /g,"textureSampleLevel($1, $1Sampler, ").replace(/\btexture\((\w+), /g,"textureSample($1, $1Sampler, ");return J.length===0?$:$.replace(N,"u.$1")},Ej=(E)=>Object.keys(E.uniforms),Lj=(E)=>{let H=Ej(E),K=H.length===0?"":`struct Uniforms {
${H.map((J)=>`  @align(16) ${J}: ${m(E.uniforms[J]??"")},`).join(`
`)}
}
@group(0) @binding(0) var<uniform> u: Uniforms;
`,j=E.textures.map((J,N)=>`@group(0) @binding(${1+N*2}) var ${J.name}: texture_2d<f32>;
@group(0) @binding(${2+N*2}) var ${J.name}Sampler: sampler;
`).join("");return`${K}${j}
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

${hj(E)}
@fragment
fn fragmentMain(input: Varyings) -> @location(0) vec4f {
  return shade(input.uv);
}
`};var Fj=x(()=>{Dj={float:"f32",vec2:"vec2f",vec3:"vec3f",vec4:"vec4f",int:"i32"},p=Object.keys(Dj).join("|")});var Mj={};Jj(Mj,{createWebgpuPass:()=>cj});var Hj="rgba8unorm",vj=`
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
`,mj=(E,H)=>Math.floor(Math.log2(Math.max(E,H)))+1,gj=(E)=>typeof E==="object"&&E!==null&&typeof Reflect.get(E,"configure")==="function"&&typeof Reflect.get(E,"getCurrentTexture")==="function",dj=async(E)=>{let H=E.createShaderModule({code:vj}),K=await E.createRenderPipelineAsync({layout:"auto",vertex:{module:H,entryPoint:"vertexMain"},fragment:{module:H,entryPoint:"fragmentMain",targets:[{format:Hj}]}}),j=E.createSampler({minFilter:"linear",magFilter:"linear"});return(J)=>{let N=E.createCommandEncoder();for(let $=1;$<J.mipLevelCount;$++){let q=E.createBindGroup({layout:K.getBindGroupLayout(0),entries:[{binding:0,resource:J.createView({baseMipLevel:$-1,mipLevelCount:1})},{binding:1,resource:j}]}),I=N.beginRenderPass({colorAttachments:[{view:J.createView({baseMipLevel:$,mipLevelCount:1}),loadOp:"clear",storeOp:"store"}]});I.setPipeline(K),I.setBindGroup(0,q),I.draw(3),I.end()}E.queue.submit([N.finish()])}},cj=async(E,H,K,j)=>{let J=s();if(J===void 0)throw new Error("WebGPU is not available.");let{queue:N}=j,$=J.getPreferredCanvasFormat(),q=j.createShaderModule({code:Lj(H)}),[I,Y]=await Promise.all([j.createRenderPipelineAsync({layout:"auto",vertex:{module:q,entryPoint:"vertexMain"},fragment:{module:q,entryPoint:"fragmentMain",targets:[{format:$}]}}),H.textures.some((F)=>F.mipmaps)?dj(j):()=>{}]),Z=Ej(H),B=new Float32Array(Math.max(1,Z.length)*4),M=j.createBuffer({size:B.byteLength,usage:g.uniform|g.copyDst}),k=j.createSampler({minFilter:"linear",magFilter:"linear",mipmapFilter:"linear"}),R=j.createTexture({size:[1,1],format:Hj,usage:w.textureBinding}),b=new Map(H.textures.map((F)=>[F.name,{mipmaps:F.mipmaps,texture:R}])),P,W=E.getContext("webgpu");if(!gj(W))throw new Error("Canvas has no WebGPU context.");W.configure({device:j,format:$,alphaMode:K.alpha?"premultiplied":"opaque"});let C=(F,X,O)=>{let D=b.get(F);if(D===void 0)throw new Error(`Shader has no texture "${F}".`);if(D.texture!==R&&D.texture.width===X&&D.texture.height===O)return D.texture;if(D.texture!==R)D.texture.destroy();return D.texture=j.createTexture({size:[X,O],format:Hj,mipLevelCount:D.mipmaps?mj(X,O):1,usage:w.textureBinding|w.copyDst|w.renderAttachment}),P=void 0,D.texture},L=()=>P??=j.createBindGroup({layout:I.getBindGroupLayout(0),entries:[...Z.length===0?[]:[{binding:0,resource:{buffer:M}}],...H.textures.flatMap((F,X)=>[{binding:1+X*2,resource:(b.get(F.name)?.texture??R).createView()},{binding:2+X*2,resource:k}])]});return{backend:"webgpu",setImage:(F,X)=>{let O=C(F,X.width,X.height);if(N.copyExternalImageToTexture({source:X},{texture:O},[X.width,X.height]),O.mipLevelCount>1)Y(O)},draw:(F)=>{for(let[D,T]of Z.entries()){let A=F[T];if(A===void 0)continue;if(typeof A==="number")B[D*4]=A;else B.set(A,D*4)}N.writeBuffer(M,0,B);let X=j.createCommandEncoder(),O=X.beginRenderPass({colorAttachments:[{view:W.getCurrentTexture().createView(),loadOp:"clear",clearValue:[0,0,0,0],storeOp:"store"}]});O.setPipeline(I),O.setBindGroup(0,L()),O.draw(3),O.end(),N.submit([X.finish()])},idle:()=>N.onSubmittedWorkDone(),destroy:()=>{W.unconfigure(),j.destroy()}}};var Cj=x(()=>{h();Fj()});var kj=async(E,H,K)=>{let j=await _j();if(j!==void 0){let{createWebgpuPass:J}=await Promise.resolve().then(() => (Cj(),Mj)),N=await J(E,H,K,j).catch(()=>{return});if(N!==void 0)return N;j.destroy()}if(!await a())return;return Xj(E,H,K)};var zj=x(()=>{h();Bj()});var Wj;var Uj=x(()=>{Wj={uniforms:{uResolution:"vec2",uSpan:"vec2",uCenter:"vec2",uCamera:"vec2",uLight:"vec2",uTime:"float",uReveal:"float",uFocus:"float",uActive:"float",uImageSize:"vec2",uArtPad:"float",uPlateRect:"vec2"},textures:[{name:"uPlate",mipmaps:!0},{name:"uClean",mipmaps:!1},{name:"uData",mipmaps:!1}],body:`const float ASPECT = 2400.0 / 1028.0;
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
`}});var Tj={};Jj(Tj,{createPlate:()=>uj});var pj=0.52,u=(...E)=>{for(let H of E)H?.close()},l=async(E,H)=>{let K=await fetch(E,{signal:H});if(!K.ok)throw new Error(`${E}: ${K.status}`);return createImageBitmap(await K.blob(),{premultiplyAlpha:"none"})},uj=async(E,H,K,j)=>{if(j.aborted||!await d()||j.aborted)return;let J=1,N=()=>{let Q=Math.min(window.devicePixelRatio,1.75)*J,z=Math.max(1,Math.round(E.clientWidth*Q)),U=Math.max(1,Math.round(E.clientHeight*Q));if(E.width!==z||E.height!==U)E.width=z,E.height=U};N();let[$,q,I,Y]=await Promise.all([kj(E,Wj,{alpha:!1}),l(H.plate,j),l(H.clean,j),l(H.data,j)]);if($===void 0){u(q,I,Y);return}let Z=!1,B=!1,M=0,k=()=>{if(Z)return;Z=!0,B=!1,cancelAnimationFrame(M),$.destroy()};if(j.addEventListener("abort",k,{once:!0}),j.aborted){u(q,I,Y),k();return}let R=H.plateRect,b=[Y.width,Y.height],P=[["uClean",I],["uData",Y],["uPlate",q]],W=async(Q)=>{let z=P[Q];if(z===void 0)return!0;let[U,_]=z;if(Z||j.aborted)return u(...P.slice(Q).map((V)=>V[1])),k(),!1;if($.setImage(U,_),_.close(),await $.idle(),Z||j.aborted)return u(...P.slice(Q+1).map((V)=>V[1])),k(),!1;return W(Q+1)};if(!await W(0))return;let C={x:0,y:0,active:0},L={x:0,y:0,active:0},F=performance.now(),X=0,O=0,D=0,T=(Q={})=>{if(Z)return;N();let{span:z,center:U}=c(E.width,E.height,K()),_=(performance.now()-F)/1000,V=Q.time??_,S=Q.camera??[L.x+Math.sin(V*0.29)*0.2,L.y+Math.cos(V*0.21)*0.1];$.draw({uResolution:[E.width,E.height],uSpan:z,uCenter:U,uCamera:S,uLight:[L.x*1.4,-L.y*1.4+0.35],uTime:V,uReveal:Q.reveal??Math.min(1,_/2.2),uFocus:pj,uActive:L.active,uImageSize:b,uArtPad:H.artPad,uPlateRect:R})},A=(Q)=>{let z=D===0?0:Q-D;if(D=Q,z===0||z>250)return;if(O+=z,X+=1,X<8)return;let U=O/X;if(X=0,O=0,U>26)J=Math.max(0.45,J*0.8);else if(U<18)J=Math.min(1,J/0.8)},f=(Q)=>{if(Z||!B)return;if(A(Q),L.x+=(C.x-L.x)*0.05,L.y+=(C.y-L.y)*0.05,L.active+=(C.active-L.active)*0.06,T(),B&&!Z)M=requestAnimationFrame(f)};if(window.matchMedia("(pointer: fine)").matches)window.addEventListener("pointermove",(Q)=>{C.x=Q.clientX/window.innerWidth*2-1,C.y=Q.clientY/window.innerHeight*2-1,C.active=1},{passive:!0,signal:j}),document.addEventListener("pointerleave",()=>{C.active=0},{signal:j});return T({reveal:0}),{backend:$.backend,render:T,start:()=>{if(B||Z)return;B=!0,D=0,M=requestAnimationFrame(f)},stop:()=>{B=!1,cancelAnimationFrame(M)},setActive:(Q)=>{C.active=Q?1:0},setPlate:async(Q,z)=>{if(Z||j.aborted)return;let U=await l(Q,j);if(Z||j.aborted){U.close();return}$.setImage("uPlate",U),U.close(),R=z,await $.idle()},dispose:k}};var Rj=x(()=>{zj();h();Uj()});h();var v={width:2400,height:1028,pad:0},e={x:420,width:1560},Vj="(max-width: 960px)";var lj=0.5,oj=[0,1],ij=[e.x/v.width,e.width/v.width],Gj=(E,H,K)=>{let j=E.querySelector("canvas"),J=E.querySelector("img"),N=E.querySelector("source[data-phone]");if(j===null||J===null||N===null)return;let $=E.querySelector("[data-plane='mid']"),q=E.querySelector("[data-plane='near']"),I=window.matchMedia(Vj),Y=()=>({aspect:v.width/v.height,focusX:lj,targetX:I.matches?0.5:0.5,zoom:1}),Z=new Set(N.srcset.split(",").map((_)=>new URL(_.trim().split(" ")[0]??"",document.baseURI).href)),B=()=>Z.has(J.currentSrc)?ij:oj,M={width:0,height:0},k=()=>{if(M.width===0||M.height===0)return;let{span:_,center:V}=c(M.width,M.height,Y()),[S,y]=B(),G=_[0]/y,i=(V[0]-S)/y,n=G<1?Math.min(1,Math.max(0,(i-G/2)/(1-G))):0.5,Sj=_[1]<1?(V[1]-_[1]/2)/(1-_[1]):0.5;E.style.setProperty("--plate-position",`${(n*100).toFixed(2)}% ${(Sj*100).toFixed(2)}%`)},R=new ResizeObserver(([_])=>{if(_===void 0)return;M={width:_.contentRect.width,height:_.contentRect.height},k()});R.observe(E),H.addEventListener("abort",()=>R.disconnect(),{once:!0}),J.addEventListener("load",k,{signal:H});let b=window.matchMedia("(prefers-reduced-motion: reduce)"),P=new URLSearchParams(window.location.search).get("reducedMotion")==="1";if(b.matches||P){j.remove();return}let W=new AbortController,C=new AbortController,L="loading",F,X=!0,O=0,D=()=>X&&document.visibilityState==="visible",T=()=>{if(L==="disposed")return;L="disposed",C.abort(),F?.dispose(),F=void 0,j.remove(),E.classList.remove("is-live"),delete E.dataset.gpu},A=()=>{if(cancelAnimationFrame(O),O=0,W.abort(),$!==null)$.style.removeProperty("transform");if(q!==null)q.style.removeProperty("transform");T()};H.addEventListener("abort",A,{once:!0}),b.addEventListener("change",(_)=>{if(_.matches)A()},{signal:W.signal});let f=()=>{if(!D()){cancelAnimationFrame(O),O=0,F?.stop();return}if(L==="live")F?.start()},o=new IntersectionObserver(([_])=>{X=_?.isIntersecting??!1,f()});if(o.observe(E),W.signal.addEventListener("abort",()=>o.disconnect(),{once:!0}),document.addEventListener("visibilitychange",f,{signal:W.signal}),window.matchMedia("(pointer: fine)").matches&&(q!==null||$!==null)){let _={x:0,y:0},V={x:0,y:0},S=()=>{if(W.signal.aborted||!D()){O=0;return}if(V.x+=(_.x-V.x)*0.07,V.y+=(_.y-V.y)*0.07,$!==null)$.style.transform=`translate3d(${(-V.x*6).toFixed(2)}px, ${(-V.y*4).toFixed(2)}px, 0)`;if(q!==null)q.style.transform=`scale(1.06) translate3d(${(-V.x*22).toFixed(2)}px, ${(-V.y*12).toFixed(2)}px, 0)`;if(Math.abs(_.x-V.x)>0.002||Math.abs(_.y-V.y)>0.002)O=requestAnimationFrame(S);else O=0};window.addEventListener("pointermove",(y)=>{if(_.x=y.clientX/window.innerWidth*2-1,_.y=y.clientY/window.innerHeight*2-1,O===0&&D())O=requestAnimationFrame(S)},{passive:!0,signal:W.signal})}let Q="",z=()=>{Q=J.currentSrc;let _=Q.endsWith(".avif");return{artPad:v.pad,plate:Q,plateRect:B(),clean:_?K.cleanAvif:K.cleanWebp,data:K.data}};(async()=>{try{if(await J.decode().catch(()=>{return}),C.signal.aborted||!await d()||C.signal.aborted){T();return}let{createPlate:_}=await Promise.resolve().then(() => (Rj(),Tj)),V=await _(j,z(),Y,C.signal);if(V===void 0||C.signal.aborted){V?.dispose(),T();return}F=V,L="live",E.classList.add("is-live"),E.dataset.gpu=V.backend;let S=Promise.resolve(),y=()=>{if(L!=="live")return;let G=J.currentSrc,i=B(),n=S;S=(async()=>{if(await n,G===Q||!J.complete||L!=="live")return;Q=G,await V.setPlate(G,i)})().catch(()=>{T()})};J.addEventListener("load",y,{signal:C.signal}),document.addEventListener("flamme:surface",(G)=>{if(L==="live")V.setActive(G instanceof CustomEvent&&typeof G.detail==="string")},{signal:C.signal}),y(),f()}catch{T()}})()};var Aj=document.querySelector("[data-plate]");if(Aj!==null){let E=new AbortController;window.addEventListener("pagehide",()=>E.abort(),{once:!0}),Gj(Aj,E.signal,{cleanAvif:"./assets/clean.avif",cleanWebp:"./assets/clean.webp",data:"./assets/data.webp"})}
