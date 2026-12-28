import * as THREE from 'three'
import type { CoastalUniforms } from './uniforms'

/** A repeatable local solar clock. Minutes wrap at midnight, including negatives. */
export function solarTime(minutes: number): {
  direction: THREE.Vector3
  elevation: number
  day: number
  gold: number
} {
  const t = (((Number.isFinite(minutes) ? minutes : 0) % 1440) + 1440) % 1440
  // A long summer evening: sunset is at 20:07.5; 19:32 is 15 degrees up.
  const sunset = 1207.5
  const phase = ((sunset - t) * Math.PI) / 720
  const elevation = 64.48978 * Math.sin(phase) * (1 + 0.52 * Math.cos(phase) ** 2)
  const angle = Math.atan2(-0.694, -1) + ((t - 1172) * Math.PI) / 720
  const y = Math.sin(THREE.MathUtils.degToRad(elevation))
  const r = Math.cos(THREE.MathUtils.degToRad(elevation))
  const direction = new THREE.Vector3(Math.sin(angle) * r, y, Math.cos(angle) * r)
  const day = THREE.MathUtils.smoothstep(elevation, -7, 7)
  const gold =
    THREE.MathUtils.smoothstep(elevation, -4, 4) * (1 - THREE.MathUtils.smoothstep(elevation, 17, 38))
  return { direction, elevation, day, gold }
}

// Trilinearly filtered periodic 3D noise: no browser canvas or external texture.
function cloudNoise() {
  const size = 32
  const bytes = new Uint8Array(size ** 3)
  let seed = 714391
  for (let i = 0; i < bytes.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    bytes[i] = seed >>> 24
  }
  const texture = new THREE.Data3DTexture(bytes, size, size, size)
  texture.format = THREE.RedFormat
  texture.type = THREE.UnsignedByteType
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  return texture
}

const vertex = `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`
const common = `
  uniform vec3 uSun;
  uniform float uDay, uGold, uStorm, uFlash, uTime;
  uniform vec3 uMist;
  varying vec3 vWorld;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
  float noise2(vec2 p) {
    vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.0),f.x),f.y);
  }
  float zig(float t, float seed) {
    float a=floor(t);
    return mix(hash(vec2(a,seed)),hash(vec2(a+1.,seed)),fract(t))-.5;
  }
  float strand(vec2 p,float width) {
    float x=p.x+.057*zig(p.y*27.,13.)+.022*zig(p.y*66.,5.)+.008*zig(p.y*176.,3.)+.003*zig(p.y*381.,1.);
    return exp(-abs(x)/width)+.13*exp(-abs(x)/(width*8.));
  }
  float bolt(vec2 p) {
    // Signed tangent-plane distance from a broken, branching leader.
    vec2 q=vec2(p.x+.423+.16*(p.y-.24),p.y);
    float fade=smoothstep(.016,.072,p.y)*(1.-smoothstep(.29,.46,p.y));
    float main=strand(q,.00092);
    float streak=.36*strand(q+vec2(max(.24-q.y,0.)*.55,0.),.00058)*smoothstep(.098,.19,q.y)*step(q.y,.24);
    streak+=.44*strand(q-vec2(max(.33-q.y,0.)*.74,0.),.0006)*smoothstep(.187,.29,q.y)*step(q.y,.33);
    return (main+streak)*fade;
  }
  vec3 skyColor(vec3 d) {
    float h=clamp(d.y,0.,1.), mu=max(dot(d,uSun),0.);
    vec3 night=mix(vec3(.032,.053,.099),vec3(.0016,.004,.014),smoothstep(0.0,.48,h));
    vec3 day=mix(vec3(.88,1.02,1.25),vec3(.023,.107,.282),1.-exp(-8.3*h));
    vec3 color=mix(night,day,uDay);
    color+=vec3(.013,.021,.03)*pow(1.-h,3.)*(1.-uDay);
    // Thin aerosol band, plus strong directional forward scattering.
    float m=length(d-uSun);
    vec3 warm=mix(vec3(1.04,1.,.94),vec3(1.53,.805,.282),uGold);
    color+=vec3(.99,.466,.127)*uGold*exp(-h*10.);
    color+=warm*(.066*pow(mu,7.)+1.96*exp(-m*8.4)+6.7*exp(-m*32.))*uDay;
    color+=warm*(1.-smoothstep(.010,.012,m))*36.*uDay;
    vec3 overcast=mix(vec3(.223,.288,.36),vec3(.024,.049,.095),smoothstep(.0,.57,h));
    return mix(color,overcast*(.18+.82*uDay),uStorm*.98);
  }
`
const finish = `
    gl_FragColor=vec4(col,1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

/** Sky and sea share live uniforms. Caller owns meshes/materials; this lease owns its noise texture. */
export function addSky(
  add: (g: THREE.BufferGeometry, m: THREE.Material, name: string) => THREE.Mesh,
  uniforms: CoastalUniforms,
  mobile: boolean,
  seaLevel: number,
  elevation: (x: number, z: number) => number,
  software=false,
): { dispose(): void } {
  const steps=software?5:mobile?8:18
  const noise = cloudNoise()
  const sky = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { ...uniforms, uCloudNoise: { value: noise } },
    vertexShader: vertex
      .replace(
        'vec4 world = modelMatrix * vec4(position, 1.0);',
        'vec4 world = vec4(position+cameraPosition,1.);',
      )
      .replace('viewMatrix * world;', 'viewMatrix * world; gl_Position.z=gl_Position.w;'),
    fragmentShader:
      'out vec4 skyFragColor;\n#define gl_FragColor skyFragColor\n' +
      common +
      `
      uniform highp sampler3D uCloudNoise;
      float layer(vec3 p) {return texture(uCloudNoise,p/32.).r;}
      float field(vec3 p) {
        float h=p.y;
        vec3 q=p*vec3(1.08,.92,1.08);
        float n=.54*layer(q)+.243*layer(q*2.11+13.49)+.124*layer(q*4.74-7.3);
        ${software?'n+=.047;':'n+=.056*layer(q*10.13)+.026*layer(q*22.7)+.011*layer(q*46.);'}
        float edge=.24*pow(abs(h-.39)*1.81,2.);
        return clamp((n-.522-edge+uStorm*.204)*8.,0.,1.)*smoothstep(.0,.12,h)*(1.-smoothstep(.8,1.,h));
      }
      void main(){
        vec3 d=normalize(vWorld-cameraPosition);
        vec3 col=skyColor(d);
        if(d.y>.004) {
          float h=max(d.y,.055);
          vec3 march=d/h;
          vec3 p=march*(1.49-.4*uStorm)+vec3(13.7+uTime*.043,0.,6.46+uTime*.023);
          p.y=0.;
          vec3 stepRay=vec3(march.x*.48,1.,march.z*.48)/float(${steps});
          float noise=fract(dot(vec2(.75487766,.56984029),gl_FragCoord.xy));
          p+=stepRay*(.19+.62*noise);
          vec3 clouds=vec3(0.);
          float through=1.;
          float forward=max(dot(d,uSun),0.);
          float edge=pow(forward,12.)+.56*pow(forward,80.);
          vec3 sunColor=mix(vec3(1.2,1.16,1.07),vec3(1.65,1.064,.551),uGold);
          vec3 shade=mix(vec3(.143,.195,.287),vec3(.027,.037,.057),uStorm);
          vec3 low=shade*(.19+.81*uDay);
          vec3 shift=vec3(uSun.x,.12+.69*uSun.y,uSun.z);
          for(int i=0;i<${steps};i++){
            float den=field(p);
            if(den>.001) {
              float ahead=field(p+shift*.21);
              float depth=.24*den+ahead*1.54+${software?'ahead':'field(p+shift*.52)'}*1.47;
              float light=exp(-depth);
              float alpha=1.-exp(-den*stepRay.y*(10.5+4.*uStorm)/(h+.33));
              float silver=light*edge;
              vec3 ambient=low*(.51+p.y*1.04+light*.52);
              vec3 scatter=ambient+sunColor*((.14+.68*p.y)*light*2.6+silver*1.84)*uDay*(1.-.96*uStorm);
              scatter+=vec3(.53,.64,1.16)*uFlash*(.046+1.78*exp(-length(d-vec3(-.472,.32,-.81))*5.))*(1.2-.6*den);
              clouds+=through*alpha*scatter;
              through*=1.-alpha;
              if(through<.018)break;
            }
            p+=stepRay;
          }
          float ridge=smoothstep(.044,.159,d.y);
          col=mix(col,clouds+col*through,ridge);
          vec2 plane=vec2(d.x/max(.16,1.+d.y),d.y);
          if(uFlash>0. && d.z<0.)col+=(vec3(9.,12.,19.)*bolt(plane)+vec3(.23,.38,.68)*exp(-length(plane-vec2(-.423,.25))*10.))*uFlash;
        }
      ` +
      finish,
  })
  const dome = add(new THREE.SphereGeometry(145, 32, 20), sky, 'coastal-sky')
  dome.renderOrder = 1000
  dome.frustumCulled = false

  const segments = software?64:mobile ? 90 : 150
  const water = new THREE.PlaneGeometry(220, 210, segments, segments)
    .rotateX(-Math.PI / 2)
    .translate(0, seaLevel, -9)
  const positions = water.getAttribute('position')
  const depths: number[] = []
  for (let i = 0; i < positions.count; i++) {
    const warp = (v: number) => v * (0.65 + 0.00000086 * Math.abs(v) ** 3)
    const x = warp(positions.getX(i)),
      z = warp(positions.getZ(i))
    positions.setXYZ(i, x, seaLevel, z)
    depths.push(seaLevel - elevation(x, z))
  }
  water.setAttribute('depthToBed', new THREE.Float32BufferAttribute(depths, 1))
  const waterVertex =
    `attribute float depthToBed; varying float vDepth;\n` +
    vertex.replace('vWorld = world.xyz;', 'vWorld = world.xyz; vDepth=depthToBed;')
  // A low-resolution height field gives ripples a stable, view-dependent
  // reflection of the far shore without another scene render or cubemap.
  const dim = 192,
    bed = new Uint8Array(dim * dim)
  for (let z = 0; z < dim; z++)
    for (let x = 0; x < dim; x++)
      bed[z * dim + x] = Math.round(
        255 * THREE.MathUtils.clamp((elevation(x - dim / 2, z - dim / 2) - seaLevel) / 24, 0, 1),
      )
  const heights = new THREE.DataTexture(bed, dim, dim, THREE.RedFormat)
  heights.minFilter = heights.magFilter = THREE.LinearFilter
  heights.needsUpdate = true
  const sea = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, heights: { value: heights } },
    vertexShader: waterVertex,
    fragmentShader:
      common +
      `
      varying float vDepth;
      uniform sampler2D heights;
      float skyline(vec3 ray){
        float t=.8, amount=0.;
        for(int i=0;i<${mobile ? 7 : 11};i++){
          float h=texture2D(heights,(vWorld.xz+ray.xz*t)/192.+.5).r*24.;
          amount=max(amount,smoothstep(-.33,.85,h-t*ray.y)*step(.06,h));
          t=t*1.44+.57;
        }
        return amount;
      }
      void main() {
        vec2 p=vWorld.xz;
        float a=noise2(p*vec2(.9,3.7)+vec2(uTime*.025,uTime*.05));
        float b=noise2(p*vec2(3.2,12.0)-vec2(uTime*.04,uTime*.09));
        float c=noise2(p*vec2(8.3,32.)+vec2(uTime*.096,0.)+a);
        vec3 n=normalize(vec3((a-.5)*.067,1.0,(b-.5)*.096+.062*(c-.5)));
        vec3 view=normalize(cameraPosition-vWorld), ray=reflect(-view,n);
        float fresnel=pow(1.0-clamp(dot(n,view),0.0,1.0),3.0);
        vec3 deep=mix(vec3(.012,.028,.045),vec3(.018,.085,.111),uDay);
        vec3 shallow=mix(vec3(.018,.04,.048),vec3(.078,.152,.143),uDay);
        vec3 col=mix(shallow,deep,smoothstep(.1,4.0,vDepth));
        float shore=skyline(ray);
        vec3 reflection=mix(skyColor(ray),vec3(.099,.136,.148)*(.19+.81*uDay),shore*.94);
        col=mix(col,reflection,.11+.5*fresnel);
        float sun=pow(max(dot(ray,normalize(uSun)),0.0),230.0);
        float flicker=noise2(p*vec2(14.,38.)+a);
        float beam=exp(-abs(dot(normalize(ray.xz),vec2(-uSun.z,uSun.x)))*14.)*max(0.,dot(ray.xz,uSun.xz));
        col+=vec3(1.65,.95,.27)*beam*(.08+3.*smoothstep(.72,.975,flicker))*uGold*(1.-uStorm);
        col+=vec3(1.8,1.1,.48)*sun*uDay*(1.0-uStorm*.8);
        col+=vec3(.19,.27,.39)*uFlash*uStorm*(.15+.85*fresnel);
        vec2 reflectedBolt=vec2(ray.x/max(.16,1.0+ray.y),ray.y);
        col+=vec3(2.8,3.9,6.1)*bolt(reflectedBolt)*uFlash*uStorm*fresnel;
        float t=(-10.-p.y)/ray.z;
        vec2 arch=vWorld.xy+ray.xy*t;
        if(t>0. && arch.y<3.28 && abs(arch.x-11.)<1.97 && (arch.y<.3 || arch.y>2.25 || abs(abs(arch.x-11.)-1.5)<.135))col*=.53;
        t=(-12.-p.y)/ray.z;
        vec2 tower=vWorld.xy+ray.xy*t;
        if(t>0. && tower.y<4.93 && abs(tower.x+5.)<.89-.051*tower.y)col*=.61;
        float foam=(1.0-smoothstep(0.0,.5,vDepth))*smoothstep(.42,.8,a)*.35;
        col=mix(col,vec3(.6,.65,.61),foam);
        float farWater=smoothstep(45.,115.,length(cameraPosition-vWorld));
        col=mix(col,uMist,farWater*.63);
        col=mix(col,skyColor(-view),smoothstep(125.,174.,length(cameraPosition-vWorld)));
      ` +
      finish,
  })
  add(water, sea, 'sunlit-ripples')
  return {
    dispose() {
      noise.dispose()
      heights.dispose()
    },
  }
}
