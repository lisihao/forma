import * as THREE from 'three'
import type { WorldFrame } from '../../src/plugins/types'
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
  // R contains smooth value noise, G a tileable inverted Worley distance.
  // Sampling the two together gives a broad moisture field and rounded,
  // eroded lobes without a nearest-feature search inside the ray marcher.
  const bytes = new Uint8Array(size ** 3 * 2)
  let seed = 714391
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let i = 0; i < bytes.length; i += 2) bytes[i] = Math.floor(random() * 256)
  const n = 8,
    points = Float32Array.from({ length: 3 * n ** 3 }, random)
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const u = (x * n) / size,
          v = (y * n) / size,
          w = (z * n) / size
        const a = Math.floor(u),
          b = Math.floor(v),
          c = Math.floor(w)
        let distance = 2
        for (let i = a - 1; i <= a + 1; i++)
          for (let j = b - 1; j <= b + 1; j++)
            for (let k = c - 1; k <= c + 1; k++) {
              const key = 3 * ((i & 7) + n * ((j & 7) + n * (k & 7)))
              const dx = i + points[key] - u,
                dy = j + points[key + 1] - v,
                dz = k + points[key + 2] - w
              distance = Math.min(distance, dx * dx + dy * dy + dz * dz)
            }
        bytes[(x + size * (y + size * z)) * 2 + 1] = Math.round(
          255 * Math.max(0, 1 - Math.sqrt(distance)),
        )
      }
  const texture = new THREE.Data3DTexture(bytes, size, size, size)
  texture.format = THREE.RGFormat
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
  uniform float uDay, uGold, uStorm, uFlash, uTime,uStrike,uHaze;
  uniform vec3 uMist;
  varying vec3 vWorld;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
  float noise2(vec2 p) {
    vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.0),f.x),f.y);
  }
  float zig(float t, float seed) {
    float a=floor(t);
    float phase=seed+uStrike*3.73;
    return mix(hash(vec2(a,phase)),hash(vec2(a+1.,phase)),fract(t))-.5;
  }
  float strand(vec2 p,float width) {
    float x=p.x+.057*zig(p.y*27.,13.)+.022*zig(p.y*66.,5.)+.008*zig(p.y*176.,3.)+.003*zig(p.y*381.,1.);
    return exp(-abs(x)/width)+.13*exp(-abs(x)/(width*8.));
  }
  float originX() { return -.423+.21*sin(17.719*uStrike); }
  float bolt(vec2 p) {
    // Signed tangent-plane distance from a broken, branching leader.
    vec2 q=vec2(p.x-originX()+.16*(p.y-.24),p.y);
    float fade=smoothstep(.016,.072,p.y)*(1.-smoothstep(.29,.46,p.y));
    float main=strand(q,.00092);
    float streak=.36*strand(q+vec2(max(.24-q.y,0.)*.55,0.),.00058)*smoothstep(.098,.19,q.y)*step(q.y,.24);
    streak+=.44*strand(q-vec2(max(.33-q.y,0.)*.74,0.),.0006)*smoothstep(.187,.29,q.y)*step(q.y,.33);
    return (main+streak)*fade;
  }
  vec3 skyColor(vec3 d) {
    float h=clamp(d.y,0.,1.), mu=max(dot(d,uSun),0.);
    vec3 night=mix(vec3(.032,.053,.099),vec3(.0016,.004,.014),smoothstep(0.0,.48,h));
    vec3 day=mix(vec3(.88,1.02,1.25),vec3(.024,.15,.388),1.-exp(-9.8*h));
    vec3 color=mix(night,day,uDay);
    color+=vec3(.013,.021,.03)*pow(1.-h,3.)*(1.-uDay);
    // Thin aerosol band, plus strong directional forward scattering.
    float m=length(d-uSun);
    vec3 warm=mix(vec3(1.04,1.,.94),vec3(1.53,.874,.303),uGold);
    color+=vec3(.96,.562,.156)*uGold*exp(-h*11.7);
    color+=warm*(.066*pow(mu,7.)+1.46*exp(-m*9.7)+6.7*exp(-m*32.))*uDay;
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
  software = false,
) {
  const steps = software ? 5 : mobile ? 8 : 18
  const noise = cloudNoise()
  // Integrate the low-frequency cloud radiance and transmittance once in a
  // bounded RGBA8 target. No float extension, readback or temporal replay.
  const volume = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false })
  const pixel = { value: new THREE.Vector2() }
  const skyVertex = `
    varying vec3 vWorld;
    varying vec4 vClip;
    void main(){
      vWorld=position+cameraPosition;
      vClip=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      gl_Position=vClip.xyww;
    }`
  const cloudMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { ...uniforms, uCloudNoise: { value: noise } },
    vertexShader: skyVertex,
    fragmentShader:
      'out vec4 skyFragColor;\n#define gl_FragColor skyFragColor\n' +
      common +
      `
      uniform highp sampler3D uCloudNoise;
      vec2 layer(vec3 p) {return texture(uCloudNoise,p/32.).rg;}
      float field(vec3 p) {
        float h=p.y;
        vec3 q=p*vec3(1.27,1.53,1.27);
        vec2 large=layer(q);
        vec2 mid=layer(q*2.17+13.49);
        vec2 fine=layer(q*5.18-7.3);
        vec2 billow=layer(q*11.2+3.4);
        float n=.447*large.x+.214*mid.x+.106*fine.x+.057*billow.x;
        n+=.18*billow.y+.064*fine.y;
        ${software ? 'n+=.047;' : 'n+=.068*layer(q*24.2).y+.039*layer(q*53.1).y;'}
        float edge=.18*pow(abs(h-.33)*1.91,2.);
        float wet=n-.654-edge+uStorm*.16;
        return clamp(wet*10.,0.,1.)*smoothstep(.035,.097,h)*(1.-smoothstep(.8,1.,h));
      }
      void main(){
        vec3 d=normalize(vWorld-cameraPosition);
        if(d.y<.054){gl_FragColor=vec4(0.,0.,0.,1.);return;}
        {
          float h=max(d.y,.055);
          vec3 march=d/h;
          vec3 p=march*(1.26-.3*uStorm)+vec3(13.7+uTime*(.032+.036*uStorm),0.,6.46+uTime*.018);
          p.y=0.;
          vec3 stepRay=vec3(march.x*.68,1.,march.z*.68)/float(${steps});
          // A neighbourhood integrates four different substeps. Decorrelate
          // the substeps just enough to avoid a repeated screen-space grid.
          vec2 sampleID=mod(floor(gl_FragCoord.xy),2.);
          float jitter=hash(floor(gl_FragCoord.xy));
          float phase=hash(floor(gl_FragCoord.xy*.5));
          float substep=fract((mod(sampleID.x+sampleID.y,2.)*2.+sampleID.y+.58*jitter)*.25+phase);
          p+=stepRay*substep;
          vec3 clouds=vec3(0.);
          float through=1.;
          float forward=max(dot(d,uSun),0.);
          float edge=pow(forward,12.)+.56*pow(forward,80.);
          vec3 sunColor=mix(vec3(1.2,1.16,1.07),vec3(1.65,1.064,.551),uGold);
          vec3 shade=mix(vec3(.123,.174,.251),vec3(.022,.033,.051),uStorm);
          vec3 low=shade*(.19+.81*uDay);
          vec3 shift=vec3(uSun.x,.12+.69*uSun.y,uSun.z);
          for(int i=0;i<${steps};i++){
            float den=field(p);
            if(den>.001) {
              float ahead=field(p+shift*.21);
              float depth=.36*den+ahead*1.47+${software ? 'ahead' : 'field(p+shift*.52)'}*1.24;
              float light=exp(-depth);
              float alpha=1.-exp(-den*stepRay.y*(10.5+4.*uStorm)/(h+.33));
              float silver=light*edge;
              vec3 ambient=low*(.52+p.y*1.13+light*.49);
              vec3 scatter=ambient+sunColor*((.061+.84*p.y)*light*3.72+silver*1.39)*uDay*(1.-.973*uStorm);
              scatter+=vec3(.53,.64,1.16)*uFlash*(.046+1.78*exp(-length(d-vec3(originX()*1.12,.32,-.81))*5.))*(1.2-.6*den);
              clouds+=through*alpha*scatter;
              through*=1.-alpha;
              if(through<.018)break;
            }
            p+=stepRay;
          }
          gl_FragColor=vec4(sqrt(clouds*.125),through);
        }
      }`,
  })
  const sky = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { ...uniforms, cloudLight: { value: volume.texture }, pixel },
    vertexShader: skyVertex,
    fragmentShader:
      common +
      `
      varying vec4 vClip;
      uniform sampler2D cloudLight;
      uniform vec2 pixel;
      void main(){
        vec3 d=normalize(vWorld-cameraPosition);
        vec3 col=skyColor(d);
        if(d.y>.004){
          vec2 uv=.5+.5*vClip.xy/vClip.w;
          vec2 a=pixel*vec2(.5,.5);
          vec2 b=vec2(-a.y,a.x);
          vec4 light=(texture2D(cloudLight,uv-a)+texture2D(cloudLight,uv+a)
                     +texture2D(cloudLight,uv-b)+texture2D(cloudLight,uv+b))*.25;
          vec3 clouds=light.rgb*light.rgb*8.;
          col=mix(col,clouds+col*light.a,smoothstep(.056,.174,d.y));
          // Long paths through warm aerosols attenuate blue most. Scatter
          // the forward lobe towards the same sun that casts deck shadows.
          float horizon=exp(-2.6*d.y);
          float facing=max(dot(d,uSun),0.);
          vec3 glow=vec3(1.0,.31,.085)*horizon*(.27+1.6*pow(facing,15.));
          vec3 late=col*mix(vec3(.75,.35,.23),vec3(.86,.65,.84),smoothstep(.1,.66,d.y));
          col=mix(col,late+glow,uHaze);
          vec2 plane=vec2(d.x/max(.16,1.+d.y),d.y);
          if(uFlash>0. && d.z<0.)col+=(vec3(9.,12.,19.)*bolt(plane)+vec3(.23,.38,.68)*exp(-length(plane-vec2(originX(),.25))*10.))*uFlash;
        }
      ` +
      finish,
  })
  const dome = add(new THREE.SphereGeometry(145, 32, 20), sky, 'coastal-sky')
  dome.renderOrder = 1000
  dome.frustumCulled = false
  const volumeScene = new THREE.Scene()
  const layer = new THREE.Mesh(dome.geometry, cloudMaterial)
  layer.frustumCulled = false
  volumeScene.add(layer)
  const size = new THREE.Vector2()
  function submit({ renderer, scene, camera }: WorldFrame) {
    const previous = renderer.getRenderTarget()
    if (previous) size.set(previous.width, previous.height)
    else renderer.getDrawingBufferSize(size)
    const scale = Math.min(
      mobile ? 0.36 : 0.5,
      Math.sqrt((mobile ? 175000 : 575000) / (size.x * size.y)),
    )
    size.multiplyScalar(scale).ceil()
    volume.setSize(Math.max(1, size.x), Math.max(1, size.y))
    pixel.value.set(1 / volume.width, 1 / volume.height)
    renderer.setRenderTarget(volume)
    try {
      renderer.render(volumeScene, camera)
    } finally {
      renderer.setRenderTarget(previous)
    }
    renderer.render(scene, camera)
  }

  const segments = software ? 64 : mobile ? 90 : 150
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
        if(uFlash>0. && ray.z<0.)col+=vec3(2.8,3.9,6.1)*bolt(reflectedBolt)*uFlash*uStorm*fresnel;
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
    submit,
    cloudMaterial,
    dispose() {
      volume.dispose()
      cloudMaterial.dispose()
      noise.dispose()
      heights.dispose()
    },
  }
}
