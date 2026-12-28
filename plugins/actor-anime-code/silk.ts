import * as THREE from 'three'
import { portraitGLSL } from './eyes'
import { type palette, cuts } from './palette'

const vertex = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
attribute vec4 ink;
varying vec3 rest, norm, eye;
varying vec4 meta;
uniform vec2 pixels;
void main() {
  vec3 transformed=position;
  vec3 objectNormal=normal;
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  rest=position;
  meta=ink;
  vec4 p=modelViewMatrix*vec4(transformed,1.);
  norm=normalize(normalMatrix*objectNormal);
  eye=-p.xyz;
  gl_Position=projectionMatrix*p;
  #ifdef EDGE
    vec2 delta=norm.xy;
    gl_Position.xy+=delta*inversesqrt(max(.035,dot(delta,delta)))*pixels*gl_Position.w;
    gl_Position.z+=.0000025*gl_Position.w;
  #endif
}`

const fragment = /* glsl */ `
varying vec3 rest, norm, eye;
varying vec4 meta;
uniform vec3 hair, indigo, silk, gem;
uniform float hem;
uniform bool painted;
${portraitGLSL}
vec3 locks(vec3 n, vec3 p, float rim, float light, float mode) {
  float u=meta.y, seed=meta.w;
  float a=u*6.28318;
  float streak=sin(50.*u+seed)+.47*sin(117.*u+3.*seed+.093*p.y);
  float grain=fract(u*7.+.037*sin(p.y*.83)+seed);
  float brush=smoothstep(.55,.97,abs(2.*grain-1.));
  float w=sin(11.*a+p.y*.066+seed)*.03;
  float band=p.y-163.6+.032*p.x*p.x+.34*sin(.71*p.x+.41*p.z)+seed*.01;
  float curl=clamp(cos(6.28318*(u-.5)),0.,1.);
  float lower=1.-smoothstep(96.,146.,p.y);
  vec3 shadow=hair*vec3(.57,.49,.66)+vec3(.024,.015,.07);
  vec3 lit=hair+vec3(.018,.032,.049);
  float solid=smoothstep(.05,.15,light+streak*.026);
  vec3 c=mix(shadow,lit,solid*.65+.21*curl);
  c=mix(c,c*vec3(.61,.72,1.)+vec3(.03,.093,.17),lower*.85);
  vec3 sheen=mix(vec3(.68,.79,1.),hair,.12);
  // A broken ink ribbon catches the key above the temples, narrower strokes
  // track the grain below it. Filter subpixel strands in wide views.
  float keep=1.-smoothstep(.029,.12,fwidth(u));
  float stripe=smoothstep(-.35,.83,streak)*keep;
  float flash=glow(vec2(band,0.),vec2(2.8,1.))*.13+.36*aa(abs(band+w)-(.098+.405*stripe+.21*curl));
  flash+=aa(abs(band-1.02)-.064)*stripe*.34;
  flash+=aa(abs(band+.91)-.056)*brush*keep*.31;
  c+=.015*streak*keep*mix(.45,1.,solid);
  c=mix(c,shadow*.84,brush*keep*.45*smoothstep(0.,.5,abs(sin(.087*p.y+seed))));
  c+=sheen*keep*stroke(grain-.18,.035)*.09*smoothstep(.34,.82,sin(.175*p.y+seed));
  c+=.095*sheen*glow(vec2(band+10.,0.),vec2(5.,1.))*smoothstep(.2,.98,cos(4.6*a+.084*p.y+seed));
  c+=.041*smoothstep(.5,.88,cos(a*2.8+seed+.048*p.y))*solid;
  c=mix(c,sheen,flash*(.3+.7*solid));
  c=mix(c,sheen,.26*pow(rim,3.)+.13*step(.925,rim));
  if (mode==12.) c*=.975+.025*sin(72.*u+.14*p.y);
  if (mode==11.) c=mix(c,sheen,.16);
  if (mode!=12.) c=mix(c,shadow*.68,.59*smoothstep(.85,.976,rim));
  return c;
}

vec3 fabric(vec3 n, float k, float rim, float light) {
  float v=meta.z;
  float shade=smoothstep(.05,.135,light);
  vec3 cream=mix(vec3(.746,.759,.893),vec3(1.,.985,.968),shade);
  vec3 navy=mix(indigo*vec3(.65,.56,.79),indigo+.048,shade);
  vec3 satin=mix(silk*vec3(.64,.65,.82),silk+.058,shade);
  vec3 gold=mix(vec3(.78,.48,.22),vec3(1.,.821,.51),shade);
  gold=mix(gold,vec3(1.,.977,.805),smoothstep(.42,.72,light)*.81);
  vec3 c=cream;
  if(k==2.||k==13.) {
    c=mix(vec3(.953,.677,.607),vec3(1.,.88,.796),shade);
    if(k==2. && rest.y<86. && abs(rest.x)>16.) {
      // Small curved surfaces otherwise collapse into a single flat tone.
      // Vary the light across the phalanges and soften the webs at their roots.
      float volume=smoothstep(-.58,.83,light);
      float web=pow(abs(sin((rest.z-4.62)*2.123)),8.)*
        smoothstep(73.,74.5,rest.y)*(1.-smoothstep(75.,76.6,rest.y));
      float crease=glow(vec2(rest.y-74.45,0.),vec2(1.75,1.));
      vec3 warm=mix(vec3(.86,.51,.46),vec3(1.,.888,.806),volume);
      c=mix(c,warm,.55);
      c=mix(c,vec3(.74,.365,.32),.27*rim*rim+.16*web+.05*crease);
    }
    if (k==13.) c=mix(c,vec3(.93,.54,.52),.38);
    if (rest.y>137.) c=mix(c,vec3(.94,.65,.614),smoothstep(139.,145.,rest.y)*.85);
  } else if(k==4.) c=navy;
  else if(k==5.) c=satin;
  else if(k==6.) c=gold;
  else if(k==7.) c=mix(gem*.49,gem,shade)+vec3(.23,.3,.26)*smoothstep(.42,.79,light);
  else if(k==8.) c=mix(vec3(.16,.122,.219),vec3(.259,.244,.357),shade);
  else if(k==15.) c=navy;
  else if(k==16. || k==18.) {
    c=k==16.?cream:navy;
    float x=rest.x, y=rest.y;
    float seam=abs(x)-6.37-.019*(y-108.)*(y-108.);
    float tuck=stroke(seam,.069)+stroke(seam-.39,.036);
    float relief=smoothstep(100.,108.,y)*(1.-smoothstep(119.,125.,y));
    c=mix(c,k==16.?vec3(.731,.736,.872):silk,.66*relief*tuck);
    c=mix(c,navy,.13*glow(vec2(seam,y-113.),vec2(.9,6.)));
  } else if (k==17.) {
    c=mix(cream,vec3(.69,.715,.853),.19*glow(vec2(rest.y-108.,0.),vec2(2.9,1.)));
    c=mix(c,navy,.08*pow(abs(sin(meta.y*21.99)),5.));
  } else if (k==20.) {
    c=navy;
    c=mix(c,gold,stroke(v-.12,.021)+stroke(v-.25,.01));
    c=mix(c,satin,stroke(v-.925,.08));
  } else if (k==21.) {
    c=navy;
    c=mix(c,gold,stroke(rest.y-1.66,.104));
    c=mix(c,navy*.5,aa(rest.y-1.52));
  }
  else if(k==9.||k==10.) {
    float u=meta.y;
    float folds=.5+.5*cos(6.283185*16.*u+.21*sin(v*4.));
    float hemline=rest.y-hem;
    c=mix(navy,satin,.18+folds*.45+.27*(1.-v));
    if(k==10.) c=mix(cream,satin,.14*folds);
    float h=v*77.+.46*sin(u*100.53);
    c=mix(c,navy,aa(h-5.));
    c=mix(c,gold,stroke(h-1.12,.19)+stroke(h-4.32,.09));
    float petal=abs(fract(u*16.+.5)-.5)*9.;
    c=mix(c,gold,stroke(petal+abs(h-3.04)*1.09-1.15,.15)*aa(h-4.7));
    c=mix(c,gem,aa(petal+abs(h-3.)-.49));
    c+=.049*pow(folds,6.);
    float y=11.3+1.56*cos(u*50.27);
    c=mix(c,gold,.86*stroke(h-y,.086));
    float du=abs(fract(8.*u+.5)-.5)*12.;
    float dv=abs(h-y-2.22);
    float star=aa(.71*du+.43*dv+.94*du*dv-.64);
    c=mix(c,gold,star);
    c=mix(c,gem,.79*aa(length(vec2(du,dv))-.27));
    c+=.12*glow(vec2(hemline,0.),vec2(16.,1.))*gem;
  }
  return c+.08*rim*rim;
}
void main(){
  vec3 n=normalize(norm);
  float k=floor(meta.x+.5);
  float rim=1.-clamp(dot(n,normalize(eye)),0.,1.);
  float light=dot(n,normalize(vec3(-.54,.71,.54)));
  vec3 color;
  #ifdef EDGE
    color= k==9.?indigo*.71 : k==0.||k==2. ? vec3(.57,.255,.237) : k==3.?vec3(.35,.31,.47):vec3(.105,.072,.18);
  #else
    if(k==0.) color=portrait(n,rest);
    else if(k==1.||k==11.||k==12.||k==14.) color=locks(n,rest,rim,light,k);
    else color=fabric(n,k,rim,light);
  #endif
  gl_FragColor=sRGBTransferEOTF(vec4(clamp(color,0.,1.),1.));
  #include <colorspace_fragment>
  if (painted) gl_FragColor.a=-1.;
}`

export function brushes() {
  const rgb = () => ({ value: new THREE.Color() })
  const uniforms = {
    hair: rgb(),
    iris: rgb(),
    indigo: rgb(),
    silk: rgb(),
    gem: rgb(),
    hem: { value: 0 },
    painted: { value: false },
    pixels: { value: new THREE.Vector2() },
    cameraGlint: { value: new THREE.Vector2() },
    profile: { value: 0 },
    lips: { value: new THREE.Vector4(0, 0, 0, 0) },
    brow: { value: new THREE.Vector4(0, 0, 0, 0) },
    gaze: { value: new THREE.Vector2() },
  }
  const settings = { vertexShader: vertex, fragmentShader: fragment, uniforms, toneMapped: false }
  const fill = new THREE.ShaderMaterial(settings)
  const edge = new THREE.ShaderMaterial({ ...settings, defines: { EDGE: 1 }, side: THREE.BackSide })
  return {
    uniforms,
    materials: [fill, edge],
    paint(style: ReturnType<typeof palette>) {
      const { ink, silk, gem, length } = cuts[style.outfit]
      const colors = { hair: style.hair, iris: style.iris, indigo: ink, silk, gem }
      for (const key of Object.keys(colors) as (keyof typeof colors)[])
        uniforms[key].value.set(colors[key]).convertLinearToSRGB()
      uniforms.hem.value = length
    },
    dispose() {
      fill.dispose()
      edge.dispose()
    },
  }
}
