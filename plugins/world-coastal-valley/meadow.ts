import * as THREE from 'three'
import type { CoastalUniforms } from './uniforms'
import { elevation, growing, trail, type AddMesh } from './landscape'
import { trampleField } from './trample'

const blade = /* glsl */ `
  attribute vec4 root;
  attribute vec2 gradient;
  uniform vec3 uSun,uMist;
  uniform float uDay,uGold,uStorm,uFlash,uTime;
  uniform sampler2D footMap;
  uniform vec2 footOrigin;
  uniform float footWidth;
  centroid varying vec3 vColor;
  centroid varying vec2 vLocal;
  centroid varying float vSeed;
  vec3 seeds(float n){
    vec3 p=fract(n*vec3(13.32,37.26,83.71));
    p+=dot(p,p.yzx+19.19);
    return fract((p.xxy+p.yzz)*p.zyx);
  }
  void main(){
    vec3 base=root.xyz;
    vec3 rnd=seeds(root.w);
    vec2 uv=(base.xz-footOrigin)/footWidth;
    vec3 stepMark=textureLod(footMap,uv,0.).rgb;
    float press=stepMark.z*step(max(abs(uv.x-.5),abs(uv.y-.5)),.499);
    vec2 push=normalize(stepMark.xy-vec2(.50196)+vec2(.00001));
    vec3 toward=cameraPosition-base;
    float dist=length(toward);
    vec2 across=normalize(vec2(toward.z,-toward.x)+vec2(.001));
    float a=rnd.x*6.2831853;
    vec2 bearing=vec2(cos(a),sin(a));
    float patchy=sin(dot(base.xz,vec2(.78,1.03)))+.73*cos(dot(base.xz,vec2(-.93,.61)));
    float band=sin(base.x*.47+base.z*.25+.68*patchy)+.62*sin(base.z*.85-base.x*.29)+.44*sin(dot(base.xz,vec2(1.81,1.03))+.6*patchy);
    float tuft=.5+.26*sin(base.x*.94+base.z*.47)+.18*sin(base.x*2.6-base.z*1.65);
    float stalk=min(1.,position.y);
    float arched=stalk*stalk;
    float dry=smoothstep(.23,.91,rnd.y+.09*band+.17*tuft+.11*patchy);
    float size=(.27+.64*root.w)*(.92+.17*band+.05*patchy);
    float width=.0032+.0059*rnd.z;
    float tip=pow(max(0.,1.-stalk),.74);
    float wave=sin(dot(base.xz,vec2(.89,.45))-1.72*uTime)+.45*sin(base.z*1.97+base.x*.23-2.57*uTime);
    vec2 curl=bearing*(.17+.68*rnd.z)+vec2(.14+.29*wave,.08+.113*wave);
    vec2 side=normalize(across*.76+vec2(-bearing.y,bearing.x)*.61);
    #ifdef INFLORESCENCE
      size=(.51+.69*rnd.z)*(.96+.05*band);
      curl*=.76;
      dry=.78+.22*rnd.y;
      width=.00125+.00084*rnd.y;
      tip=1.;
      side=across;
    #endif
    #ifdef BLOSSOM
      size=(.59+.44*rnd.z)*(.98+.09*band);
      curl*=.4;
      width=.00195;
      tip=1.;
      dry=.06;
    #endif
    // Distance thinning is stochastic and nested within each tile, with a
    // gradual tip retreat into the scanned ground cover at the outer edge.
    float fade=1.-smoothstep(37.,65.,dist);
    // Keep near-lens stems from crossing the camera plane during low flight.
    // An upright walker above the canopy sees the full pressure footprint.
    float clearance=max(smoothstep(.19,1.08,length(toward.xz)),smoothstep(.99,1.53,toward.y));
    size*=fade*mix(.14,1.,clearance);
    float bend=smoothstep(0.,1.,press)*(.82+.18*rnd.y);
    float amount=length(curl);
    vec3 pos=base;
    pos.y+=size*(stalk*(1.-.86*bend)-.27*amount*amount*stalk*arched*(1.-bend))-.025;
    vec2 flatPose=push*(.43*stalk+.47*arched)+bearing*arched*(.13+.18*rnd.x);
    pos.xz+=size*mix(curl*arched,flatPose,bend);
    pos.y+=bend*(dot(gradient,pos.xz-base.xz)+size*(.087+.12*rnd.z)*stalk);
    float widening=1.+smoothstep(5.,22.,dist)*1.15+smoothstep(19.,51.,dist)*1.1;
    pos.xz+=side*position.x*width*tip*widening;
    #ifdef INFLORESCENCE
      pos.xz+=across*position.x*position.z*(.005+.009*rnd.x);
    #endif
    #ifdef BLOSSOM
      float species=floor(root.w*4.);
      if(position.y>1.){
        vec2 petal=position.xz;
        float radius=length(petal);
        float r=(.014+.015*rnd.y)*(species==2.?.65:1.);
        vec2 crosswind=vec2(-bearing.y,bearing.x);
        pos.xz+=(bearing*petal.x+crosswind*petal.y)*r;
        pos.y+=r*((position.y-1.1)*(.53+.49*rnd.x)+dot(petal,vec2(.33,-.21))
             +radius*radius*(species==2.?.54:.12)+.105*sin(5.*petal.x+3.*petal.y+a));
      }
    #endif
    vLocal=vec2(position.x,stalk);
    vSeed=root.w;
    vec3 facing=normalize(vec3(-bearing.x,.21+stalk*amount,-bearing.y));
    float leaf=abs(dot(facing,uSun));
    float back=pow(max(0.,dot(-toward/max(.001,dist),uSun)),6.);
    float light=(.08+1.07*leaf)*(.51+.71*rnd.z);
    float upper=smoothstep(.03,.96,stalk);
    float openSky=clamp(.86+.32*band+.32*tuft-.19*patchy,.26,1.62);
    vec3 pigment=mix(vec3(.078,.136,.031),vec3(.52,.322,.085),dry);
    vec3 cyan=vec3(.011,.029,.038)*(.49+.54*upper);
    vec3 ambient=cyan+pigment*vec3(.17,.26,.24)*(.17+.66*upper);
    vec3 direct=mix(vec3(.94,1.,.92),vec3(1.37,1.04,.50),uGold);
    vec3 lightThrough=mix(vec3(.39,.49,.061),vec3(1.29,.72,.143),dry);
    float transmission=back*(.033+1.27*upper)*(.18+.97*root.w);
    vec3 lit=(pigment*(.25+light)*direct+lightThrough*transmission);
    float ao=(.072+.928*upper*sqrt(upper))*openSky;
    vec3 col=ambient+lit*ao*(.19+.81*uDay)*(1.-.91*uStorm);
    col*=.4+.78*rnd.x;
    // Only sun-facing cuts catch the hot streak along a folded blade.
    float rim=pow(max(0.,1.-abs(dot(facing,toward/max(.001,dist)))),9.);
    col+=vec3(1.33,.9,.36)*rim*upper*upper*(.14+.86*back)*openSky*(1.-uStorm);
    col*=mix(1.,.62+.37*upper,bend);
    #ifdef INFLORESCENCE
      col+=vec3(.52,.30,.091)*(.27+1.93*back)*smoothstep(.76,.94,stalk)*(.5+1.17*rnd.y)*(1.-.85*uStorm);
    #endif
    #ifdef BLOSSOM
      vec3 petal=species<1. ? vec3(1.27,1.2,.99) : species<2. ? vec3(.96,.53,.12) :
                 species<3. ? vec3(.48,.34,.56) : vec3(.92,.57,.5);
      if(position.y>1.) {
        float r=length(position.xz);
        float vein=.87+.16*sin(dot(position.xz,vec2(73.,63.))+a)+.18*r;
        col=mix(vec3(.74,.32,.037),petal*vein,smoothstep(.23,.44,r)) *
          (.39+.83*leaf+.61*back)*(1.-.61*uStorm);
      }
    #endif
    col=col*mix(vec3(.088,.137,.214),vec3(1.),uDay)+uFlash*vec3(.22,.27,.38)*(.095+upper*.83)*(.32+.68*rnd.y)*(.58+.42*light);
    float haze=1.-exp(-max(dist-9.,0.)*(.0046+.009*uStorm));
    vColor=mix(col,uMist,haze);
    gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
  }`
const fragment = /* glsl */ `
  centroid varying vec3 vColor;
  centroid varying vec2 vLocal;
  centroid varying float vSeed;
  void main(){
    float vein=.88+.12*(1.-abs(vLocal.x))+.09*exp(-abs(vLocal.x)*17.);
    #ifdef INFLORESCENCE
      if(vLocal.y>.785){
        float t=(vLocal.y-.785)/.215;
        float side=sign(vLocal.x);
        float x=abs(vLocal.x);
        float q=t*(12.+floor(vSeed*10.))-.95*x+side*.31+vSeed;
        float bell=sin(clamp(t,0.,1.)*3.14159);
        float barb=fract(q)-.5;
        float span=pow(bell,.68)*(.53+.19*sin(floor(q)*19.+vSeed*32.))+.08;
        float grain=length(vec2(x/span,barb*2.8));
        if(x>.105*(1.-t*t) && grain>1. && (abs(barb)>.036 || x>span*1.48)) discard;
        vein=.57+max(0.,1.-grain)*.96+.21*sin(floor(q)*18.+vSeed);
      }
    #endif
    gl_FragColor=vec4(max(vec3(.0001),vColor*vein),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`

type Kind = 'blade' | 'stalk' | 'flower'
function ribbon(kind: Kind) {
  const geo = new THREE.InstancedBufferGeometry()
  const vertices: number[] = [],
    indices: number[] = []
  const levels = kind === 'stalk' ? [0, 0.26, 0.53, 0.785, 0.786, 0.9, 1] : [0, 0.25, 0.5, 0.75, 1]
  for (const [i, t] of levels.entries()) {
    const ear = kind === 'stalk' && i >= 4 ? 1 : 0
    vertices.push(-1, t, ear, 1, t, ear)
    const j = i * 2
    if (i) indices.push(j - 2, j - 1, j, j, j - 1, j + 1)
  }
  if (kind === 'blade') {
    // Reuse the same vertices for two-segment and single-triangle silhouettes.
    // The tip positions coincide, so the last quad only needs one triangle.
    geo.setDrawRange(0, indices.length)
    indices.push(0, 1, 4, 4, 1, 5, 4, 5, 8, 0, 1, 8)
  }
  if (kind === 'flower') {
    // Anther disc and a whorl of individually cupped, round-ended petals.
    const center = vertices.length / 3
    vertices.push(0, 1.37, 0)
    const petals = 13
    for (let k = 0; k < petals; k++) {
      const a = (k * 2 * Math.PI) / petals
      const off = vertices.length / 3
      const tilt = 0.08 * Math.sin(k * 27.1),
        length = 0.92 + 0.08 * Math.cos(k * 7)
      for (const [angle, r, y] of [
        [a - 0.242, 0.245, 1.14],
        [a - 0.24, 0.6, 1.18],
        [a - 0.193, 0.88, 1.27],
        [a - 0.106, 1, 1.26],
        [a + 0.04, 0.98, 1.25],
        [a + 0.163, 0.92, 1.26],
        [a + 0.207, 0.72, 1.25],
        [a + 0.242, 0.245, 1.14],
        [a, 0.6, 1.04],
      ]) {
        vertices.push(Math.sin(angle) * r * length, y + tilt * r, Math.cos(angle) * r * length)
      }
      indices.push(center, off, off + 7)
      for (let j = 0; j < 8; j++) indices.push(off + 8, off + j, off + ((j + 1) % 8))
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geo.setIndex(indices)
  return geo
}

export function addMeadow(add: AddMesh, u: CoastalUniforms, mobile: boolean, software = false) {
  const field = trampleField()
  const shared = {
    ...u,
    footMap: { value: field.texture },
    footOrigin: { value: field.origin },
    footWidth: { value: field.extent },
  }
  const material = (defines: Record<string, number>) =>
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: blade,
      fragmentShader: fragment,
      uniforms: shared,
      defines,
    })
  const leaf = material({}),
    ears = material({ INFLORESCENCE: 1 }),
    flowers = material({ BLOSSOM: 1 })
  let state = 84721
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  const cells: {
    mesh: THREE.Mesh
    geo: THREE.InstancedBufferGeometry
    sphere: THREE.Sphere
    count: number
    kind: Kind
  }[] = []
  const totals = { blade: 0, stalk: 0, flower: 0 }
  const span = 7
  for (let z = -14; z < 35; z += span)
    for (let x = -28; x < 35; x += span) {
      const edge = z < -7 || z >= 28 || x < -21 || x >= 28
      const density = (software ? 58 : mobile ? 191 : 324) * (edge ? 0.14 : 1)
      const blades: number[] = [],
        stems: number[] = [],
        petals: number[] = []
      const box = new THREE.Box3(),
        point = new THREE.Vector3()
      // Interpolate a small CPU lattice for hundreds of thousands of placements.
      const n = 28,
        pitch = span / n
      const heights = new Float32Array((n + 1) ** 2)
      for (let j = 0; j <= n; j++)
        for (let i = 0; i <= n; i++) heights[i + j * (n + 1)] = elevation(x + pitch * i, z + pitch * j)
      const sample = (a: number, b: number) => {
        const fx = (a - x) / pitch,
          fz = (b - z) / pitch,
          i = Math.floor(fx),
          j = Math.floor(fz),
          k = i + j * (n + 1)
        const s = fx - i,
          t = fz - j
        return (
          (heights[k] * (1 - s) + heights[k + 1] * s) * (1 - t) +
          (heights[k + n + 1] * (1 - s) + heights[k + n + 2] * s) * t
        )
      }
      for (let k = 0; k < span * span * density; k++) {
        const a = x + span * random(),
          b = z + span * random()
        if (!growing(a, b)) continue
        const y = sample(a, b)
        if (y < -0.62 || (z < -7 && a > -17 && a < 16)) continue
        const slope =
          Math.abs(sample(a + (a - x > 3 ? -0.11 : 0.11), b) - y) +
          Math.abs(sample(a, b + (b - z > 3 ? -0.11 : 0.11)) - y)
        if (slope > 0.086 || (slope > 0.045 && random() > 0.55)) continue
        const path = trail(a, b)
        const wear = THREE.MathUtils.smoothstep(path + 0.12 * Math.sin(a * 3.6 + b * 4), 0.09, 0.94)
        if (random() > 0.105 + 0.895 * wear) continue
        const seed = random()
        blades.push(a, y, b, seed * (0.24 + 0.76 * wear))
        if (random() < 0.019 * wear) stems.push(a, y, b, random())
        if (
          random() < 0.0031 * wear &&
          Math.sin(a * 1.6 - b * 2.6) + Math.cos(b * 2.3 + a * 1.51) > 0.35
        ) {
          const species = Math.floor(random() * 4)
          for (let j = 0; j < 5; j++) {
            const ax = THREE.MathUtils.clamp(a + random() * 0.51 - 0.255, x, x + span - 0.001)
            const bz = THREE.MathUtils.clamp(b + random() * 0.51 - 0.255, z, z + span - 0.001)
            petals.push(ax, sample(ax, bz), bz, (species + random()) * 0.25)
          }
        }
        box.expandByPoint(point.set(a, y, b))
      }
      if (!blades.length) continue
      const sphere = box.expandByScalar(1.6).getBoundingSphere(new THREE.Sphere())
      for (const [roots, mat, kind] of [
        [blades, leaf, 'blade'],
        [stems, ears, 'stalk'],
        [petals, flowers, 'flower'],
      ] as const) {
        if (!roots.length) continue
        const geo = ribbon(kind)
        geo.setAttribute('root', new THREE.InstancedBufferAttribute(new Float32Array(roots), 4))
        const gradient = new Int8Array(roots.length / 2)
        for (let k = 0; k < roots.length; k += 4) {
          const a = roots[k],
            b = roots[k + 2],
            sx = a - x > 3 ? -0.13 : 0.13,
            sz = b - z > 3 ? -0.13 : 0.13
          gradient[k / 2] = Math.round(
            127 * THREE.MathUtils.clamp((sample(a + sx, b) - roots[k + 1]) / sx, -1, 1),
          )
          gradient[k / 2 + 1] = Math.round(
            127 * THREE.MathUtils.clamp((sample(a, b + sz) - roots[k + 1]) / sz, -1, 1),
          )
        }
        geo.setAttribute('gradient', new THREE.InstancedBufferAttribute(gradient, 2, true))
        geo.boundingSphere = sphere
        geo.boundingBox = box
        const count = (geo.instanceCount = roots.length / 4)
        const mesh = add(geo, mat, 'meadow-' + kind)
        totals[kind] += count
        cells.push({ mesh, geo, sphere, count, kind })
      }
    }
  let submitted = 0
  const frustum = new THREE.Frustum(),
    view = new THREE.Matrix4(),
    lastView = new THREE.Matrix4()
  // The two panes of a comparison share the ground but have separate frusta.
  // Preparing either view must never age the trail or emit a new footprint.
  function prepare(camera: THREE.PerspectiveCamera) {
    const p = camera.position
    camera.updateMatrixWorld()
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    if (view.equals(lastView)) return
    lastView.copy(view)
    frustum.setFromProjectionMatrix(view)
    submitted = 0
    for (const { mesh, geo, sphere, count, kind } of cells) {
      const range = Math.max(0, sphere.distanceToPoint(p))
      const limit = kind === 'blade' ? 65 : kind === 'stalk' ? 40 : 29
      mesh.visible = range < limit && frustum.intersectsSphere(sphere)
      if (!mesh.visible) continue
      if (kind === 'blade') {
        if (range < 22) geo.setDrawRange(0, 24)
        else if (range < 41) geo.setDrawRange(24, 9)
        else geo.setDrawRange(33, 3)
      }
      const ratio = 1 - 0.92 * THREE.MathUtils.smoothstep(range, 22, 43)
      geo.instanceCount = Math.ceil(
        count * ratio * (1 - THREE.MathUtils.smoothstep(range, limit * 0.68, limit)),
      )
      if (kind === 'blade') submitted += geo.instanceCount
    }
  }
  return {
    prepare,
    step(now: number, camera: THREE.PerspectiveCamera, walking: boolean) {
      const p = camera.position
      prepare(camera)
      return field.step(now, walking && growing(p.x, p.z) ? p : undefined)
    },
    dispose: field.dispose,
    stats: () => ({ ...totals, submitted, tracks: field.count() }),
  }
}
