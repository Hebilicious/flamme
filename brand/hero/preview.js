var Fj=Object.defineProperty;var l=(E,H)=>{for(var K in H)Fj(E,K,{get:H[K],enumerable:!0,configurable:!0,set:(j)=>H[K]=()=>j})};var U=(E,H)=>()=>(E&&(H=E(E=0)),H);var n,y,T,Lj=(E)=>typeof E==="object"&&E!==null&&typeof Reflect.get(E,"requestAdapter")==="function"&&typeof Reflect.get(E,"getPreferredCanvasFormat")==="function",d=()=>{let E=Reflect.get(navigator,"gpu");return Lj(E)?E:void 0},Rj=async(E)=>{let H=E.createTexture({size:[1,1],format:"rgba8unorm",usage:T.renderAttachment|T.copySrc}),K=E.createBuffer({size:4,usage:y.mapRead|y.copyDst}),j=E.createCommandEncoder();j.beginRenderPass({colorAttachments:[{view:H.createView(),loadOp:"clear",clearValue:[1,0.5,0,1],storeOp:"store"}]}).end(),j.copyTextureToBuffer({texture:H},{buffer:K,bytesPerRow:256},[1,1]),E.queue.submit([j.finish()]);let J=await K.mapAsync(1).then(()=>Array.from(new Uint8Array(K.getMappedRange())),()=>[]);return H.destroy(),K.destroy(),J[0]===255&&J[1]===128&&J[2]===0&&J[3]===255},t=async()=>{let E=d();if(E===void 0)return;let H=await E.requestAdapter({powerPreference:"low-power"}).catch(()=>null);if(H===null||H.info.isFallbackAdapter||n.test(H.info.description))return;return H.requestDevice().catch(()=>{return})},m,s,r=async()=>{let E=await t();if(E===void 0)return!1;if(await Rj(E))return m=E,!0;return E.destroy(),!1},a=async()=>{if(!await(s??=r()))return;let E=m;return m=void 0,E??t()},v=()=>{let E=document.createElement("canvas").getContext("webgl2");if(E===null)return;let H=E.getExtension("WEBGL_debug_renderer_info"),K=String(E.getParameter(H===null?E.RENDERER:H.UNMASKED_RENDERER_WEBGL));return E.getExtension("WEBGL_lose_context")?.loseContext(),K},Cj=()=>new Promise((E)=>{if(typeof Worker==="undefined"||typeof OffscreenCanvas==="undefined"){E(v());return}let H=URL.createObjectURL(new Blob([`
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
`],{type:"text/javascript"})),K=new Worker(H),j=(J)=>{URL.revokeObjectURL(H),E(J)};K.addEventListener("message",(J)=>j(typeof J.data==="string"?J.data:v())),K.addEventListener("error",()=>j(v()))}),kj,p=()=>kj??=Cj().then((E)=>E!==void 0&&!n.test(E)),b=async()=>await(s??=r())||await p(),e=(E)=>{let H=Reflect.get(globalThis,"scheduler"),K=typeof H==="object"&&H!==null?Reflect.get(H,"postTask"):void 0;if(typeof K==="function")return Promise.resolve(Reflect.apply(K,H,[()=>{return},{delay:E}])).then(()=>{return});return new Promise((j)=>setTimeout(j,E))};var G=U(()=>{n=/swiftshader|llvmpipe|softpipe|software/i,y={mapRead:1,copyDst:8,uniform:64},T={copySrc:1,copyDst:2,textureBinding:4,renderAttachment:16}});var x=(E,H,K)=>{let j=E/H,J=j>K.aspect?[1,K.aspect/j]:[j/K.aspect,1];J[0]/=K.zoom,J[1]/=K.zoom;let _=(A,O)=>Math.min(1-O/2,Math.max(O/2,A)),Q=_(K.focusX-(K.targetX-0.5)*J[0],J[0]);return{span:J,center:[Q,_(0.5,J[1])]}};var Ej=`#version 300 es
in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`,Hj=(E)=>["#version 300 es","precision highp float;",...E.textures.map((H)=>`uniform sampler2D ${H.name};`),...Object.entries(E.uniforms).map(([H,K])=>`uniform ${K} ${H};`),"in vec2 vUv;","out vec4 outColor;","float atan2(float y, float x) { return atan(y, x); }",E.body].join(`
`);var Jj=(E,H,K)=>{let j=E.createShader(H);if(j===null)throw new Error("WebGL cannot create a shader.");return E.shaderSource(j,K),E.compileShader(j),j},Kj=(E,H,K)=>{let j=E.getContext("webgl2",{alpha:K.alpha,premultipliedAlpha:!0,antialias:!1,powerPreference:"high-performance"});if(j===null)throw new Error("WebGL 2 is not available.");j.getExtension("KHR_parallel_shader_compile");let J=j.createProgram();j.attachShader(J,Jj(j,j.VERTEX_SHADER,Ej)),j.attachShader(J,Jj(j,j.FRAGMENT_SHADER,Hj(H))),j.bindAttribLocation(J,0,"aPosition"),j.linkProgram(J),j.bindBuffer(j.ARRAY_BUFFER,j.createBuffer()),j.bufferData(j.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),j.STATIC_DRAW),j.enableVertexAttribArray(0),j.vertexAttribPointer(0,2,j.FLOAT,!1,0,0);let _=new Map(H.textures.map((Y,q)=>{let L=j.createTexture();return j.activeTexture(j.TEXTURE0+q),j.bindTexture(j.TEXTURE_2D,L),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_WRAP_S,j.CLAMP_TO_EDGE),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_WRAP_T,j.CLAMP_TO_EDGE),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_MAG_FILTER,j.LINEAR),j.texParameteri(j.TEXTURE_2D,j.TEXTURE_MIN_FILTER,Y.mipmaps?j.LINEAR_MIPMAP_LINEAR:j.LINEAR),[Y.name,{handle:L,unit:q,mipmaps:Y.mipmaps}]})),Q=(Y)=>{let q=_.get(Y);if(q===void 0)throw new Error(`Shader has no texture "${Y}".`);return j.activeTexture(j.TEXTURE0+q.unit),j.bindTexture(j.TEXTURE_2D,q.handle),q},A,O=()=>{if(A!==void 0)return A;if(j.getProgramParameter(J,j.LINK_STATUS)!==!0)throw new Error(j.getProgramInfoLog(J)??"WebGL program failed to link.");j.useProgram(J);for(let[Y,{name:q}]of H.textures.entries())j.uniform1i(j.getUniformLocation(J,q),Y);return A=new Map(Object.keys(H.uniforms).map((Y)=>[Y,j.getUniformLocation(J,Y)])),A};return{backend:"webgl2",setImage:(Y,q)=>{let L=Q(Y);if(j.texImage2D(j.TEXTURE_2D,0,j.RGBA,j.RGBA,j.UNSIGNED_BYTE,q),L.mipmaps)j.generateMipmap(j.TEXTURE_2D)},draw:(Y)=>{let q=O();j.viewport(0,0,E.width,E.height);for(let[L,X]of Object.entries(Y)){let D=q.get(L);if(D===void 0||D===null)continue;if(typeof X==="number")j.uniform1f(D,X);else j.uniform2f(D,X[0],X[1])}j.drawArrays(j.TRIANGLES,0,3)},idle:async()=>{let Y=j.fenceSync(j.SYNC_GPU_COMMANDS_COMPLETE,0);if(Y===null)return;j.flush();while(!j.isContextLost()&&j.getSyncParameter(Y,j.SYNC_STATUS)!==j.SIGNALED)await e(4);j.deleteSync(Y)},destroy:()=>{j.getExtension("WEBGL_lose_context")?.loseContext()}}};var Qj=U(()=>{G()});var $j,w,P=(E)=>{let H=$j[E];if(H===void 0)throw new Error(`Unsupported shader type "${E}".`);return H},zj=(E,H,K)=>{let j=K.split(",").map((Q)=>Q.trim().split(/\s+/)).filter((Q)=>Q.length===2),J=j.map(([Q,A])=>`${A}_: ${P(Q)}`).join(", "),_=j.map(([,Q])=>`
  var ${Q} = ${Q}_;`).join("");return`fn ${H}(${J}) -> ${P(E)} {${_}`},Wj=(E)=>{let H=E.body.lastIndexOf("void main() {"),K=E.body.lastIndexOf("}");if(H<0||K<H)throw new Error("Shader body must end with void main().");let j=`${E.body.slice(0,H)}fn shade(vUv: vec2f) -> vec4f {
  var outColor: vec4f;${E.body.slice(H+13,K)}  return outColor;
}
`,J=Object.keys(E.uniforms),_=new RegExp(`(?<![.\\w])(${J.join("|")})\\b`,"g"),Q=j.replace(new RegExp(`^(${w}) (\\w+)\\(([^)]*)\\) \\{$`,"gm"),(A,O,Y,q)=>zj(O,Y,q)).replace(new RegExp(`^const (${w}) (\\w+) =`,"gm"),(A,O,Y)=>`const ${Y}: ${P(O)} =`).replace(new RegExp(`\\b(${w}) (\\w+) =`,"g"),(A,O,Y)=>`var ${Y}: ${P(O)} =`).replace(new RegExp(`\\b(${w})\\(`,"g"),(A,O)=>`${P(O)}(`).replace(/\btextureLod\((\w+), /g,"textureSampleLevel($1, $1Sampler, ").replace(/\btexture\((\w+), /g,"textureSample($1, $1Sampler, ");return J.length===0?Q:Q.replace(_,"u.$1")},c=(E)=>Object.keys(E.uniforms),Yj=(E)=>{let H=c(E),K=H.length===0?"":`struct Uniforms {
${H.map((J)=>`  @align(16) ${J}: ${P(E.uniforms[J]??"")},`).join(`
`)}
}
@group(0) @binding(0) var<uniform> u: Uniforms;
`,j=E.textures.map((J,_)=>`@group(0) @binding(${1+_*2}) var ${J.name}: texture_2d<f32>;
@group(0) @binding(${2+_*2}) var ${J.name}Sampler: sampler;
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

${Wj(E)}
@fragment
fn fragmentMain(input: Varyings) -> @location(0) vec4f {
  return shade(input.uv);
}
`};var Zj=U(()=>{$j={float:"f32",vec2:"vec2f",vec3:"vec3f",vec4:"vec4f",int:"i32"},w=Object.keys($j).join("|")});var _j={};l(_j,{createWebgpuPass:()=>Pj});var o="rgba8unorm",Uj=`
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
`,Tj=(E,H)=>Math.floor(Math.log2(Math.max(E,H)))+1,Gj=(E)=>typeof E==="object"&&E!==null&&typeof Reflect.get(E,"configure")==="function"&&typeof Reflect.get(E,"getCurrentTexture")==="function",Sj=async(E)=>{let H=E.createShaderModule({code:Uj}),K=await E.createRenderPipelineAsync({layout:"auto",vertex:{module:H,entryPoint:"vertexMain"},fragment:{module:H,entryPoint:"fragmentMain",targets:[{format:o}]}}),j=E.createSampler({minFilter:"linear",magFilter:"linear"});return(J)=>{let _=E.createCommandEncoder();for(let Q=1;Q<J.mipLevelCount;Q++){let A=E.createBindGroup({layout:K.getBindGroupLayout(0),entries:[{binding:0,resource:J.createView({baseMipLevel:Q-1,mipLevelCount:1})},{binding:1,resource:j}]}),O=_.beginRenderPass({colorAttachments:[{view:J.createView({baseMipLevel:Q,mipLevelCount:1}),loadOp:"clear",storeOp:"store"}]});O.setPipeline(K),O.setBindGroup(0,A),O.draw(3),O.end()}E.queue.submit([_.finish()])}},Pj=async(E,H,K,j)=>{let J=d();if(J===void 0)throw new Error("WebGPU is not available.");let{queue:_}=j,Q=J.getPreferredCanvasFormat(),A=j.createShaderModule({code:Yj(H)}),[O,Y]=await Promise.all([j.createRenderPipelineAsync({layout:"auto",vertex:{module:A,entryPoint:"vertexMain"},fragment:{module:A,entryPoint:"fragmentMain",targets:[{format:Q}]}}),H.textures.some((V)=>V.mipmaps)?Sj(j):()=>{}]),q=c(H),L=new Float32Array(Math.max(1,q.length)*4),X=j.createBuffer({size:L.byteLength,usage:y.uniform|y.copyDst}),D=j.createSampler({minFilter:"linear",magFilter:"linear",mipmapFilter:"linear"}),z=j.createTexture({size:[1,1],format:o,usage:T.textureBinding}),W=new Map(H.textures.map((V)=>[V.name,{mipmaps:V.mipmaps,texture:z}])),R,C=E.getContext("webgpu");if(!Gj(C))throw new Error("Canvas has no WebGPU context.");C.configure({device:j,format:Q,alphaMode:K.alpha?"premultiplied":"opaque"});let $=(V,B,N)=>{let F=W.get(V);if(F===void 0)throw new Error(`Shader has no texture "${V}".`);if(F.texture!==z&&F.texture.width===B&&F.texture.height===N)return F.texture;if(F.texture!==z)F.texture.destroy();return F.texture=j.createTexture({size:[B,N],format:o,mipLevelCount:F.mipmaps?Tj(B,N):1,usage:T.textureBinding|T.copyDst|T.renderAttachment}),R=void 0,F.texture},I=()=>R??=j.createBindGroup({layout:O.getBindGroupLayout(0),entries:[...q.length===0?[]:[{binding:0,resource:{buffer:X}}],...H.textures.flatMap((V,B)=>[{binding:1+B*2,resource:(W.get(V.name)?.texture??z).createView()},{binding:2+B*2,resource:D}])]});return{backend:"webgpu",setImage:(V,B)=>{let N=$(V,B.width,B.height);if(_.copyExternalImageToTexture({source:B},{texture:N},[B.width,B.height]),N.mipLevelCount>1)Y(N)},draw:(V)=>{for(let[F,Z]of q.entries()){let M=V[Z];if(M===void 0)continue;if(typeof M==="number")L[F*4]=M;else L.set(M,F*4)}_.writeBuffer(X,0,L);let B=j.createCommandEncoder(),N=B.beginRenderPass({colorAttachments:[{view:C.getCurrentTexture().createView(),loadOp:"clear",clearValue:[0,0,0,0],storeOp:"store"}]});N.setPipeline(O),N.setBindGroup(0,I()),N.draw(3),N.end(),_.submit([B.finish()])},idle:()=>_.onSubmittedWorkDone(),destroy:()=>{C.unconfigure(),j.destroy()}}};var Vj=U(()=>{G();Zj()});var Bj=async(E,H,K)=>{let j=await a();if(j!==void 0){let{createWebgpuPass:J}=await Promise.resolve().then(() => (Vj(),_j)),_=await J(E,H,K,j).catch(()=>{return});if(_!==void 0)return _;j.destroy()}if(!await p())return;return Kj(E,H,K)};var Nj=U(()=>{G();Qj()});var Oj;var qj=U(()=>{Oj={uniforms:{uResolution:"vec2",uSpan:"vec2",uCenter:"vec2",uCamera:"vec2",uLight:"vec2",uTime:"float",uReveal:"float",uFocus:"float",uActive:"float",uImageSize:"vec2",uArtPad:"float",uPlateRect:"vec2"},textures:[{name:"uPlate",mipmaps:!0},{name:"uClean",mipmaps:!1},{name:"uData",mipmaps:!1}],body:`const float ASPECT = 2400.0 / 1028.0;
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
`}});var Aj={};l(Aj,{createPlate:()=>bj});var yj=0.52,f=async(E)=>{let H=await fetch(E);if(!H.ok)throw new Error(`${E}: ${H.status}`);return createImageBitmap(await H.blob(),{premultiplyAlpha:"none"})},bj=async(E,H,K,j)=>{if(!await b())return;let J=1,_=()=>{let Z=Math.min(window.devicePixelRatio,1.75)*J,M=Math.max(1,Math.round(E.clientWidth*Z)),k=Math.max(1,Math.round(E.clientHeight*Z));if(E.width!==M||E.height!==k)E.width=M,E.height=k};_();let[Q,A,O,Y]=await Promise.all([Bj(E,Oj,{alpha:!1}),f(H.plate),f(H.clean),f(H.data)]);if(Q===void 0)return;if(j.aborted){Q.destroy();return}let q=H.plateRect,L=[Y.width,Y.height];for(let[Z,M]of[["uClean",O],["uData",Y],["uPlate",A]])Q.setImage(Z,M),M.close(),await Q.idle();let X={x:0,y:0,active:0},D={x:0,y:0,active:0},z=performance.now(),W=0,R=!1,C=0,$=0,I=0,V=(Z={})=>{_();let{span:M,center:k}=x(E.width,E.height,K()),i=(performance.now()-z)/1000,h=Z.time??i,Dj=Z.camera??[D.x+Math.sin(h*0.29)*0.2,D.y+Math.cos(h*0.21)*0.1];Q.draw({uResolution:[E.width,E.height],uSpan:M,uCenter:k,uCamera:Dj,uLight:[D.x*1.4,-D.y*1.4+0.35],uTime:h,uReveal:Z.reveal??Math.min(1,i/2.2),uFocus:yj,uActive:D.active,uImageSize:L,uArtPad:H.artPad,uPlateRect:q})},B=(Z)=>{let M=I===0?0:Z-I;if(I=Z,M===0||M>250)return;if($+=M,C+=1,C<8)return;let k=$/C;if(C=0,$=0,k>26)J=Math.max(0.45,J*0.8);else if(k<18)J=Math.min(1,J/0.8)},N=(Z)=>{if(B(Z),D.x+=(X.x-D.x)*0.05,D.y+=(X.y-D.y)*0.05,D.active+=(X.active-D.active)*0.06,V(),R)W=requestAnimationFrame(N)};if(window.matchMedia("(pointer: fine)").matches)window.addEventListener("pointermove",(Z)=>{X.x=Z.clientX/window.innerWidth*2-1,X.y=Z.clientY/window.innerHeight*2-1,X.active=1},{passive:!0,signal:j}),document.addEventListener("pointerleave",()=>{X.active=0},{signal:j});return j.addEventListener("abort",()=>{R=!1,cancelAnimationFrame(W),Q.destroy()},{once:!0}),V({reveal:0}),{backend:Q.backend,render:V,start:()=>{if(R)return;R=!0,I=0,W=requestAnimationFrame(N)},stop:()=>{R=!1,cancelAnimationFrame(W)},setActive:(Z)=>{X.active=Z?1:0},setPlate:async(Z,M)=>{let k=await f(Z);Q.setImage("uPlate",k),k.close(),q=M,await Q.idle()}}};var Ij=U(()=>{Nj();G();qj()});G();var S={width:2400,height:1028,pad:0},g={x:420,width:1560},jj="(max-width: 960px)";var xj=0.5,wj=[0,1],fj=[g.x/S.width,g.width/S.width],Xj=(E,H,K)=>{let j=E.querySelector("canvas"),J=E.querySelector("img"),_=E.querySelector("source[data-phone]");if(j===null||J===null||_===null)return;let Q=E.querySelector("[data-plane='mid']"),A=E.querySelector("[data-plane='near']"),O=window.matchMedia(jj),Y=()=>({aspect:S.width/S.height,focusX:xj,targetX:O.matches?0.5:0.5,zoom:1}),q=new Set(_.srcset.split(",").map(($)=>new URL($.trim().split(" ")[0]??"",document.baseURI).href)),L=()=>q.has(J.currentSrc)?fj:wj,X={width:0,height:0},D=()=>{if(X.width===0||X.height===0)return;let{span:$,center:I}=x(X.width,X.height,Y()),[V,B]=L(),N=$[0]/B,F=(I[0]-V)/B,Z=N<1?Math.min(1,Math.max(0,(F-N/2)/(1-N))):0.5,M=$[1]<1?(I[1]-$[1]/2)/(1-$[1]):0.5;E.style.setProperty("--plate-position",`${(Z*100).toFixed(2)}% ${(M*100).toFixed(2)}%`)},z=new ResizeObserver(([$])=>{if($===void 0)return;X={width:$.contentRect.width,height:$.contentRect.height},D()});if(z.observe(E),H.addEventListener("abort",()=>z.disconnect(),{once:!0}),J.addEventListener("load",D,{signal:H}),window.matchMedia("(prefers-reduced-motion: reduce)").matches||new URLSearchParams(window.location.search).get("reducedMotion")==="1"){j.remove();return}if(window.matchMedia("(pointer: fine)").matches&&(A!==null||Q!==null)){let $={x:0,y:0},I={x:0,y:0},V=0,B=()=>{if(I.x+=($.x-I.x)*0.07,I.y+=($.y-I.y)*0.07,Q!==null)Q.style.transform=`translate3d(${(-I.x*6).toFixed(2)}px, ${(-I.y*4).toFixed(2)}px, 0)`;if(A!==null)A.style.transform=`scale(1.06) translate3d(${(-I.x*22).toFixed(2)}px, ${(-I.y*12).toFixed(2)}px, 0)`;if(Math.abs($.x-I.x)>0.002||Math.abs($.y-I.y)>0.002)V=requestAnimationFrame(B);else V=0};window.addEventListener("pointermove",(N)=>{if($.x=N.clientX/window.innerWidth*2-1,$.y=N.clientY/window.innerHeight*2-1,V===0)V=requestAnimationFrame(B)},{passive:!0,signal:H}),H.addEventListener("abort",()=>cancelAnimationFrame(V),{once:!0})}let R="",C=()=>{R=J.currentSrc;let $=R.endsWith(".avif");return{artPad:S.pad,plate:R,plateRect:L(),clean:$?K.cleanAvif:K.cleanWebp,data:K.data}};J.decode().catch(()=>{return}).then(async()=>{if(H.aborted||!await b())return;let{createPlate:$}=await Promise.resolve().then(() => (Ij(),Aj));return $(j,C(),Y,H)}).then(($)=>{if($===void 0){if(!H.aborted)j.remove();return}E.classList.add("is-live"),E.dataset.gpu=$.backend;let I=!0,V=()=>I&&document.visibilityState==="visible"?$.start():$.stop(),B=Promise.resolve(),N=()=>{let Z=J.currentSrc,M=L();B=B.then(async()=>{if(Z===R||!J.complete||H.aborted)return;R=Z,await $.setPlate(Z,M)}),B.catch(()=>{$.stop(),j.remove(),E.classList.remove("is-live")})};J.addEventListener("load",N,{signal:H}),N();let F=new IntersectionObserver(([Z])=>{I=Z?.isIntersecting??!1,V()});F.observe(E),H.addEventListener("abort",()=>F.disconnect(),{once:!0}),document.addEventListener("visibilitychange",V,{signal:H}),document.addEventListener("flamme:surface",(Z)=>{$.setActive(Z instanceof CustomEvent&&typeof Z.detail==="string")},{signal:H})},()=>{j.remove()})};var Mj=document.querySelector("[data-plate]");if(Mj!==null){let E=new AbortController;window.addEventListener("pagehide",()=>E.abort(),{once:!0}),Xj(Mj,E.signal,{cleanAvif:"./assets/clean.avif",cleanWebp:"./assets/clean.webp",data:"./assets/data.webp"})}
