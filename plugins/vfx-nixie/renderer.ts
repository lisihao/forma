// This entire module, including the CPU simulator, is reached only by a cast.
// The host owns the camera, the WebGL renderer and the presentation clock.
import * as T from 'three'
import {
  ParticleEffectRunner,
  PARTICLE_INSTANCE_STRIDE as stride,
  createDefaultParticleEffect,
  createRandomParticleScalar,
  createConstantParticleScalar,
} from 'nixie-fx'
import type { Circle } from '../../src/showcase/contracts'
import type { HabitatStage } from '../../src/habitat/stage'
type Surface = NonNullable<ReturnType<HabitatStage['workSurface']>>
const tones = {
  sunset: [0xffa645, 0xfff5c3],
  glacier: [0x38e4ee, 0xd6f9ff],
  rose: [0xff487a, 0xffe1ac],
}

const seal = /* glsl */ `
  varying vec2 v;
  uniform vec3 hue,fire;
  uniform float t,n,spin,energy;
  const float TAU=6.2831853;
  float line(float d,float w){
    float aa=max(.001,fwidth(d)*.66);
    return 1.-smoothstep(w-aa,w+aa,abs(d));
  }
  float ring(float d,float w){return line(d,w)+.46*exp(-abs(d)*57.);}
  float wedge(float a,float k){return (fract(a*k/TAU+.5)-.5)*TAU/k;}
  void main(){
    float r=length(v),a=r>0.?atan(v.y,v.x):0.;
    float angle=a+t*spin*.26, inner=a-t*spin*.46;
    float sector=wedge(angle,n);
    float tips=cos(sector*n);
    float stroke=ring(r-.98,.005)+ring(r-.951,.002)+ring(r-.813,.003)+ring(r-.764,.006);
    float mark=wedge(angle,n*12.);
    stroke+=line(mark*r,.003)*step(.86+.038*cos(n*angle*3.),r)*step(r,.932);
    // Two nested star polygons, petal tracery and rotating compass diamonds.
    float w=TAU/n;
    float p=r*cos(wedge(inner,n*.5));
    float q=r*cos(wedge(inner+w,n*.5));
    stroke+=ring(p-.72*cos(w),.004)*step(r,.73)+ring(q-.72*cos(w),.004)*step(r,.73);
    stroke+=ring(r-(.44+.265*cos(n*inner)),.003)*.77;
    stroke+=ring(r-.319,.003)+ring(r-.28,.006);
    vec2 local=vec2(.73*r*sector,r-.78);
    float cut=abs(local.x)*1.65+abs(local.y)*.7;
    stroke+=ring(cut-.064,.004)+2.*exp(-length(local)*48.);
    stroke+=line(wedge(angle+n,n*4.)*r,.002)*step(.222,r)*step(r,.262);
    stroke+=ring(abs(cos(n*.5*inner))*.185+.025-r,.006);
    float arc=.52+.48*sin(t*2.4-angle*3.);
    float pulse=exp(-abs(r-fract(t*.57))*25.);
    float light=exp(-r*7.)+.28*exp(-abs(r-.89)*12.)+pulse*.36;
    vec3 color=mix(hue,fire,clamp(.12*stroke+.78*arc*arc+.22*tips,0.,1.));
    float a1=clamp(stroke+light*.76,0.,1.)*energy;
    gl_FragColor=vec4(color*(1.85+light*3.8+stroke*.63),a1);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`
const sparkV = /* glsl */ `
  uniform float now,spin,scale;
  attribute float age,seed;
  varying float brightness,pin;
  void main(){
    float life=clamp(age,0.,1.);
    float azimuth=dot(position.xy,position.xy)>0.?atan(position.y,position.x):0.;
    float a=azimuth+now*spin*(.26+seed*.44)+life*1.64;
    float r=length(position.xy)*(.48+.59*sin(life*3.14))*(1.-.35*life);
    vec3 at=vec3(cos(a)*r,.025+life*(.52+seed*1.24),sin(a)*r);
    vec4 p=modelViewMatrix*vec4(at,1.);
    gl_Position=projectionMatrix*p;
    pin=clamp(seed,0.,1.);
    brightness=sin(life*3.14159)*(.63+.37*sin(11.*now+seed*91.));
    gl_PointSize=clamp(scale*(.034+.111*pow(max(0.,seed),4.))*brightness/max(.1,-p.z),1.,72.);
  }`
const sparkF = /* glsl */ `
  varying float brightness,pin;
  uniform vec3 hue,fire;
  uniform float energy;
  void main(){
    vec2 p=abs(gl_PointCoord*2.-1.);
    float d=length(p);
    float k=exp(-6.*d)+.95*exp(-d*1.8-39.*min(p.x,p.y))+.26*max(0.,1.-d);
    gl_FragColor=vec4(mix(hue,fire,pin)*3.8,energy*brightness*k);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`
export function constellation(surface: Surface, data: Circle) {
  const { scene, from, canvas } = surface
  const root = new T.Group()
  root.name = 'Forma • NixieFX'
  root.position.set(from.x + data.x, 0.013, from.z + data.z)
  const [warm, bright] = tones[data.palette]
  const now = { value: 0 },
    energy = { value: 0 }
  const uniforms = {
    hue: { value: new T.Color(warm) },
    fire: { value: new T.Color(bright) },
    t: now,
    now,
    energy,
    n: { value: data.rays },
    spin: { value: data.twist },
    scale: { value: canvas.height },
  }
  const common = { transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms }
  const plane = new T.Mesh(
    new T.PlaneGeometry(2.5, 2.5).rotateX(-Math.PI / 2),
    new T.ShaderMaterial({
      ...common,
      vertexShader:
        'varying vec2 v;void main(){v=(uv-.5)*2.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: seal,
    }),
  )
  const f = createDefaultParticleEffect('arc', 'Arc')
  f.targetProfile = 'three-world-3d'
  const emitter = f.emitters[0]
  emitter.maxParticles = 460
  emitter.duration = 2.8
  emitter.loop = false
  emitter.spawn.shape = 'circle'
  emitter.spawn.radius = 1
  emitter.spawn.radiusValue = createConstantParticleScalar(1, 0, 2)
  emitter.spawn.radiusThickness = 0.78
  emitter.spawn.rate = 192
  emitter.spawn.rateValue = createConstantParticleScalar(192, 0, 500)
  emitter.initializeParticle.lifetime = createRandomParticleScalar(0.74, 1.83, 0, 3)
  const sim = new ParticleEffectRunner(f)
  sim.reset(f, [0, 0, 0], 0, data.seed)
  sim.emitBurst(emitter.id, { count: 92 })
  const particles = sim.states[0]
  const geom = new T.BufferGeometry()
  const xyz = new T.BufferAttribute(new Float32Array(particles.capacity * 3), 3)
  const seed = new T.BufferAttribute(new Float32Array(particles.capacity), 1)
  const age = new T.BufferAttribute(new Float32Array(particles.capacity), 1)
  geom.setAttribute('position', xyz)
  geom.setAttribute('age', age)
  geom.setAttribute('seed', seed)
  const sparks = new T.Points(
    geom,
    new T.ShaderMaterial({ ...common, vertexShader: sparkV, fragmentShader: sparkF }),
  )
  sparks.frustumCulled = false
  // A pair of tapered, luminous ribbons sweeping up from the seal.
  const veil = new T.Mesh(
    new T.CylinderGeometry(1, 1, 1, 80, 1, true),
    new T.ShaderMaterial({
      ...common,
      side: T.DoubleSide,
      forceSinglePass: true,
      vertexShader: `
      varying vec2 at;
      void main(){
        at=uv;
        vec3 p=position;
        p.y=(p.y+.5)*1.06;
        p.xz*=.96-.24*p.y;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
      fragmentShader: `
      varying vec2 at;
      uniform float t,energy,spin;
      uniform vec3 hue,fire;
      void main(){
        float a=at.x*6.2831853;
        // Edge samples may extrapolate past the upper rim on MSAA targets.
        float h=clamp(at.y,0.,1.);
        float m=sin(2.*a-12.*h+3.6*t*spin);
        float edge=exp(-31.*abs(m))+.23*exp(-3.*abs(m));
        float wavy=.5+.5*sin(39.*a-t*2.+.5*sin(7.*a));
        float flame=pow(max(0.,wavy),6.)*.11*exp(-h*4.);
        float v=(.08*exp(-h*8.)+edge*.64+flame)*pow(max(0.,1.-h),1.8);
        gl_FragColor=vec4(mix(hue,fire,min(1.,.15+h))*2.4,clamp(v*energy,0.,1.));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
  root.add(plane, veil, sparks)
  scene.add(root)
  let last = 0,
    peak = 0
  const ramp = T.MathUtils.smoothstep
  return {
    tick(t: number) {
      const dt = Math.max(0, t - last)
      last = t
      // Small simulation steps preserve bursts if the presentation skips frames.
      for (let stamp = t - dt; stamp < t;) {
        const next = Math.min(t, stamp + 1 / 30)
        sim.update(next - stamp, next)
        stamp = next
      }
      now.value = t
      energy.value = ramp(t, 0, 0.45) * (1 - ramp(t, 3.12, 4.54))
      root.scale.setScalar(
        data.radius * (0.05 + 0.95 * ramp(t, 0, 0.74)) * (1 - 0.91 * ramp(t, 3.48, 4.54)),
      )
      uniforms.scale.value = canvas.height * data.radius
      const { activeCount: count, instanceData: rows } = particles
      peak = Math.max(peak, count)
      for (let i = 0; i < count; i++) {
        const offset = i * stride
        xyz.setXYZ(i, rows[offset], rows[offset + 2], rows[offset + 1])
        seed.setX(i, rows[offset + 8])
        age.setX(i, rows[offset + 3] / Math.max(0.01, rows[offset + 7]))
      }
      xyz.needsUpdate = age.needsUpdate = seed.needsUpdate = true
      geom.setDrawRange(0, count)
      surface.request()
      return { elapsed: t, peak, count, energy: energy.value, engine: 'nixie-fx@0.1.28' }
    },
    dispose() {
      sim.stop()
      root.removeFromParent()
      for (const obj of [plane, veil, sparks]) {
        obj.geometry.dispose()
        obj.material.dispose()
      }
      surface.request()
    },
  }
}
