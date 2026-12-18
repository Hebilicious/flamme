import type { ShaderSource } from '../../../brand/hero/src/gpu/shader.ts';

/** Camera rays intersect the photosphere, segmented annuli, crystal faces and a mirror plane. */
export const sun: ShaderSource = {
  uniforms: { uSize: 'vec2', uPointer: 'vec2', uTime: 'float', uLight: 'float' },
  textures: [],
  body: `
const float tau = 6.2831853;

float hash(vec3 p) {
  p = fract(p * vec3(0.1031,0.11369,0.13787));
  p += vec3(dot(p,p.yzx + vec3(19.19)));
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f*f*(vec3(3.0)-2.0*f);
  float l = mix(mix(hash(i),hash(i+vec3(1.0,0.0,0.0)),f.x),
                mix(hash(i+vec3(0.0,1.0,0.0)),hash(i+vec3(1.0,1.0,0.0)),f.x),f.y);
  i.z += 1.0;
  float h = mix(mix(hash(i),hash(i+vec3(1.0,0.0,0.0)),f.x),
                mix(hash(i+vec3(0.0,1.0,0.0)),hash(i+vec3(1.0,1.0,0.0)),f.x),f.y);
  return mix(l,h,f.z);
}

float turbulence(vec3 p) {
  float sum = 0.0;
  float weight = 0.51;
  for (int j = 0; j < 6; j++) {
    sum += weight * noise3(p);
    p = p.yzx * 2.09 + vec3(1.3,4.7,0.8);
    weight *= 0.53;
  }
  return sum;
}

vec3 spin(vec3 p, vec3 axis, float a) {
  return p*cos(a) + cross(axis,p)*sin(a) + axis*dot(axis,p)*(1.0-cos(a));
}

vec3 plasma(vec3 n, float limb) {
  vec3 p = spin(n,vec3(0.0,1.0,0.0),0.026*uTime);
  float t = 0.12*uTime;
  float convection = turbulence(p*4.2+vec3(0.0,t,0.0));
  vec3 cell = 12.0*p + vec3(2.7*convection, t+1.7*convection, t*0.7);
  vec3 twist = vec3(noise3(cell),noise3(cell.zxy+vec3(9.0)),noise3(cell.yzx));
  vec3 filaments = 3.4*cell + 4.1*twist;
  float ridges = abs(turbulence(filaments)-0.51);
  float granules = turbulence(filaments*4.2);
  float heat = 0.54*convection + 0.21*granules + 0.25*twist.x + 0.31*ridges;
  heat = (heat - 0.52)*2.15 + 0.31 + 0.33*limb;
  vec3 color = mix(vec3(0.67,0.025,0.001),vec3(1.0,0.45,0.013),smoothstep(0.0,0.54,heat));
  color = mix(color,vec3(1.0,0.89,0.38),smoothstep(0.44,0.84,heat));
  color += vec3(0.6,0.67,0.65)*smoothstep(0.68,1.15,heat);
  return color + vec3(0.52,0.42,0.16)*exp(-limb*13.0);
}

vec3 corona(vec3 foot, vec3 rd, float r) {
  vec3 axis = foot / max(r,0.001);
  vec3 radial = spin(axis,vec3(0.0,1.0,0.0),uTime*0.016);
  float beam = turbulence(radial*8.0+vec3(0.0,uTime*0.028,0.0));
  float ray = pow(noise3(radial*73.0),3.0) + 0.35*noise3(radial*200.0);
  float h = max(r-1.0,0.0);
  float light = (0.18+beam*beam*1.2+ray*0.65)*exp(-h*(7.0-3.5*beam));
  light += (0.09+ray*0.115)*exp(-1.45*h);
  if (r < 1.46) {
    float fire = 0.0;
    for (int j = 0; j < 9; j++) {
      vec3 q = foot+rd*(float(j)-4.0)*0.083;
      float d = length(q)-1.0;
      vec3 gas = q*9.0 + vec3(uTime*0.087,d*5.0-uTime*0.12,0.0);
      float filament = abs(noise3(gas+vec3(noise3(gas*2.8)))-0.5);
      fire += exp(-filament*29.0 - d*(21.0-9.2*beam))*(0.14+0.86*noise3(gas*6.0));
    }
    light += fire*1.48;
    float a = atan2(radial.y,radial.x);
    float loops = abs(fract(7.0*a/tau+0.13*sin(0.31*uTime))-0.5);
    float arc = length(vec2(loops*0.9,h))-0.24*beam-0.055;
    float lace = turbulence(17.0*foot+vec3(0.1*uTime));
    light += 2.6*exp(-104.0*abs(arc+0.12*(lace-0.5)))*smoothstep(0.48,0.72,beam);
  }
  return vec3(1.55,0.49,0.065)*light + vec3(1.0,0.72,0.33)*exp(-h*64.0);
}

vec4 orbit(vec3 ro, vec3 rd, vec3 axis, float radius, float width, float phase, float parts, float depth) {
  vec3 n = normalize(axis);
  float cosTheta = dot(n,rd);
  float distanceToPlane = -dot(ro,n)/cosTheta;
  vec3 hit = ro+rd*distanceToPlane;
  float radial = length(hit);
  float uBand = (radial-radius)/width;
  if (distanceToPlane <= 0.0 || distanceToPlane >= depth || abs(uBand)>1.0) {
    return vec4(0.0);
  }
  vec3 tangent = normalize(cross(n,hit));
  vec3 basis = normalize(cross(n,vec3(0.0,0.0,1.0)));
  float angle = atan2(dot(hit,cross(n,basis)),dot(hit,basis));
  float segment = fract((angle+phase)*parts/tau+1.0);
  if (segment < 0.047 && width > 0.02) {
    return vec4(0.0);
  }
  float bevel = sign(uBand)*smoothstep(0.72,1.0,abs(uBand));
  vec3 normal = normalize(-sign(cosTheta)*n + (bevel*1.6+uBand*0.12)*hit/radial);
  vec3 reflection = reflect(rd,normal);
  float glint = dot(reflection,-hit/radial);
  float shine = sin(angle*3.0+0.4+0.28*phase+1.6*reflection.x+bevel);
  float highlight = pow(max(shine,0.0),11.0);
  float shine2 = pow(max(0.0,cos(angle*7.0-1.2+uBand*0.28)),14.0);
  float fresnel = pow(1.0-abs(dot(rd,normal)),3.0);
  float grain = hash(floor(hit*920.0));
  float groove = smoothstep(0.017,0.033,abs(uBand-0.48));
  vec3 steel = vec3(0.051,0.045,0.042)+vec3(0.58,0.45,0.33)*(0.41+0.4*shine);
  steel += vec3(0.66,0.82,1.0)*(highlight+0.77*shine2+0.26*fresnel);
  steel *= 0.85+0.16*grain;
  steel += vec3(1.0,0.64,0.22)*pow(max(glint,0.0),3.0)*1.46;
  if (width > 0.03) {
    float ticks = step(0.86,fract(angle*42.0/tau*5.0))*step(0.53,uBand);
    steel *= (0.55+0.45*smoothstep(0.1,0.19,abs(uBand-0.17)))*groove*(0.25+0.75*smoothstep(0.11,0.15,abs(uBand+0.28)))*(1.0-0.85*ticks);
    steel += vec3(1.0,0.58,0.19)*step(0.94,abs(uBand));
    steel += vec3(0.98,0.9,0.67)*(1.0-smoothstep(0.0,0.018,abs(segment-0.067)));
  }
  return vec4(steel,distanceToPlane);
}

vec4 crystal(vec3 ro, vec3 rd, vec3 center, vec3 axis, float turn, float len, float depth) {
  vec3 y = normalize(axis);
  vec3 x = spin(normalize(cross(y,center)),y,turn);
  vec3 z = cross(x,y);
  vec3 v = ro-center;
  float nearT = 0.0;
  float farT = depth;
  vec3 normal = y;
  for (int j = 0; j < 8; j++) {
    float side = 2.0*step(4.0,float(j))-1.0;
    float a = float(j)*1.57079633+0.785398;
    vec3 face = (x*cos(a)*5.5 + z*sin(a)*8.0 + y*side)/len;
    float b = dot(face,rd);
    float plane = (1.0-dot(face,v))/b;
    if (b < 0.0 && plane > nearT) {
      nearT = plane;
      normal = normalize(face);
    }
    if (b > 0.0) { farT = min(farT,plane); }
  }
  if (nearT >= farT || nearT <= 0.0) { return vec4(0.0); }
  vec3 hit = ro+rd*nearT;
  vec3 ray = refract(rd,normal,0.66);
  float lens = length(cross(hit,ray));
  float along = dot(hit-center,y)/len;
  float cut = dot(hit-center,x)/len;
  vec3 colors = vec3(0.5)+0.35*cos(vec3(0.3,2.5,4.6)+vec3(lens*8.0+cut*13.0+turn));
  float edge = pow(1.0-abs(dot(normal,rd)),2.0);
  vec3 color = mix(vec3(0.12,0.23,0.36),colors,0.56+edge*0.3);
  color += vec3(1.0,0.75,0.26)*(1.0-smoothstep(0.95,1.34,lens))*1.3;
  color += vec3(0.4,0.85,1.0)*edge + vec3(0.6,0.72,0.8)*exp(-abs(cut)*90.0);
  color *= 0.74 + 0.35*sin(8.2*along+turn*2.0) + 0.7*pow(abs(along),5.0);
  color += vec3(0.66,0.82,1.0)*exp(-42.0*(farT-nearT));
  return vec4(color,nearT);
}

vec3 scene(vec3 ro, vec3 rd, vec3 sky) {
  float line = -dot(rd,ro);
  vec3 foot = ro+line*rd;
  float r = length(foot);
  float depth = 30.0;
  vec3 color = sky;
  if (r < 1.0) {
    float limb = sqrt(1.0-r*r);
    depth = line-limb;
    color = plasma(foot-limb*rd,limb);
  } else {
    vec3 glow = corona(foot,rd,r);
    color = mix(sky+glow,sky*vec3(1.0,0.96,0.9)+glow*vec3(0.9,0.22,0.055)-vec3(0.01,0.25,0.51)*min(glow.r,1.0),uLight);
  }
  float t = uTime*0.043;
  for (int j = 0; j < 7; j++) {
    vec3 axis = vec3(-0.32,0.86,0.43);
    float rad = 1.54;
    float band = 0.089;
    float phase = t+0.32;
    float count = 4.0;
    if (j == 1) { rad = 1.70; band = 0.012; }
    if (j == 2) { rad = 1.36; band = 0.009; }
    if (j == 3 || j == 4) {
      axis = vec3(0.68,0.43,0.71);
      rad = 1.46+float(j-3)*0.12;
      band = 0.047-float(j-3)*0.037;
      phase = -t*0.71+0.12;
      count = 3.0;
    }
    if (j == 5) { axis = vec3(0.1,0.1,1.0); rad = 1.32; band = 0.006; }
    if (j == 6) { axis = vec3(0.19,0.91,0.19); rad = 1.91; band = 0.005; }
    vec4 ring = orbit(ro,rd,axis,rad,band,phase,count,depth);
    if (ring.w > 0.0) { color = ring.xyz; depth = ring.w; }
  }
  for (int j = 0; j < 6; j++) {
    float a = float(j)*tau/6.0 + t*0.83 + 0.22;
    vec3 pos = vec3(cos(a),sin(a),0.33*sin(a*2.0+0.8))*1.54;
    vec3 axis = vec3(-sin(a+0.32),cos(a+0.32),0.25*cos(a*3.0));
    float len = 0.39+0.14*cos(float(j)*3.14);
    if (length(cross(pos-ro,rd)) < len+0.1) {
      vec4 gem = crystal(ro,rd,pos,axis,1.3*a+t,len,depth);
      if (gem.w > 0.0) { color = gem.xyz; depth = gem.w; }
    }
  }
  float haze = exp(-abs(r-1.0)*5.3);
  return color+vec3(1.0,0.44,0.1)*haze*0.17;
}

void main() {
  vec2 p = (vUv-vec2(0.5,0.54))*uSize/min(uSize.x/4.62,uSize.y/4.48);
  vec3 ro = vec3(0.0,0.0,6.7);
  vec3 rd = normalize(vec3(p,-6.7));
  vec3 up = vec3(0.0,1.0,0.0);
  vec3 side = vec3(1.0,0.0,0.0);
  ro = spin(spin(ro,side,uPointer.y),up,uPointer.x);
  rd = spin(spin(rd,side,uPointer.y),up,uPointer.x);
  float r = length(p);
  vec3 base = mix(vec3(0.024,0.027,0.047),vec3(0.98,0.969,0.941),uLight);
  vec3 sky = base+vec3(0.082,0.025,0.009)*exp(-0.6*r);
  vec2 cell = (p+uPointer*0.22)*29.0;
  float seed = hash(vec3(floor(cell),1.0));
  float star = smoothstep(0.83,1.0,seed)*exp(-length(fract(cell)-vec2(seed,0.35))*19.0);
  sky += vec3(0.92,0.86,0.78)*star*(1.0-1.65*uLight);
  float floorDist = (-1.69-ro.y)/rd.y;
  vec3 color = sky;
  if (floorDist>0.0 && floorDist<6.7) {
    vec3 point = ro+floorDist*rd;
    float ripple = noise3(point*vec3(18.0,1.0,120.0));
    vec3 mirrorRay = reflect(rd,normalize(vec3(0.022*ripple,1.0,0.055*(ripple-0.5))));
    vec3 reflected = scene(point,mirrorRay,sky);
    float stripe = abs(fract(length(point.xz)*2.45)-0.5);
    float groove = exp(-120.0*stripe);
    color = mix(base,reflected,0.21+0.19*ripple);
    color += vec3(1.0,0.52,0.17)*exp(-abs(point.x)*2.45)*(0.15+0.34*ripple);
    color += vec3(0.35,0.22,0.11)*groove;
  } else {
    color = scene(ro,rd,sky);
  }
  float gleam = exp(-abs(p.y+1.69)*14.0-abs(p.x)*1.23);
  color += vec3(0.57,0.24,0.055)*gleam;
  outColor = vec4(color,1.0);
}
`,
};
