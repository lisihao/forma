import * as THREE from 'three'
import type { Pack } from './pack'
import { patch } from './complexion'

const optical = `
uniform vec3 irisColor;
uniform float fine;
// Each entry is a head-local X sample with [lower Y, upper Y].
// It follows both morphology and expression; the cornea can never paint
// a catchlight on the outside of a closed eyelid.
uniform vec3 rimSamples[26];
vec2 lidBounds(){
 int base=vFace.x>0.?0:13;
 float x=abs(vFace.x);
 float f=clamp((x-rimSamples[base].x)/max(.001,rimSamples[base+12].x-rimSamples[base].x),0.,1.)*12.;
 int i=min(11,int(f));
 return mix(rimSamples[base+i].yz,rimSamples[base+i+1].yz,f-float(i));
}
float fleck(float p){return fract(sin(p*475.82)*183.643);}
`
const irisSurface = `
 vec2 boundaries=lidBounds();
 vec2 xy=(vAtlas-.5)*6.02;
 // The transparent, convex outer surface and this recessed iris are
 // independent GNM meshes. A small view offset adds stromal parallax.
 vec3 V=normalize(vViewPosition);
 vec2 stroma=xy+V.xy*.090*fine;
 float r=length(stroma);
 float a=atan(stroma.y,stroma.x);
 float pigment=max(smoothstep(.07,.41,vDermis.a),1.-smoothstep(.89,1.02,r))*(1.-smoothstep(.86,1.08,r));
 float black=max(smoothstep(.62,.87,vDermis.a),1.-smoothstep(.393,.435,r));
 float grain=sin(a*96.+2.*sin(a*21.+r*9.))*.11+.24*fleck(floor(a*127.))
     +.15*sin(a*87.+r*11.+sin(a*14.));
 vec3 ring=irisColor*(.88+fine*(grain+.34*cos(r*21.+a*.59)));
 ring+=fine*vec3(.105,.048,.009)*(1.-smoothstep(.47,.79,r));
 ring*=1.-.75*smoothstep(.78,.974,r);
 vec3 sclera=mix(vec3(.60,.52,.474),vec3(.29,.115,.102),smoothstep(1.,2.25,r));
 float topShadow=smoothstep(.00032,.008,boundaries.y-vFace.y);
 float bottomShadow=smoothstep(-.00015,.0025,vFace.y-boundaries.x);
 float shade=mix(1.,(.21+.79*topShadow)*(.68+.32*bottomShadow),fine);
 ring*=vec3(.61,.55,.53);
 diffuseColor.rgb=shade*mix(mix(sclera,ring,pigment),vec3(.009,.004,.003),black);
`
const wetSurface = `
 vec2 rim=lidBounds();
 vec3 V=normalize(vViewPosition);
 vec3 R=reflect(-V,normal);
 float fres=pow(1.-max(0.,dot(normal,V)),4.);
 // Two area emitters reflected by the animated outer corneal normal.
 float broad=1.-smoothstep(.08,.29,length((R.xy-vec2(-.38,.37))*vec2(.95,1.54)));
 float mainLight=1.-smoothstep(.082,.139,length((R.xy-vec2(-.31,.265))*vec2(1.,.82)));
 float windowLight=1.-smoothstep(.047,.090,length(R.xy-vec2(.39,.109)));
 float visible=smoothstep(-.00008,.00043,vFace.y-rim.x)*smoothstep(.00002,.00041,rim.y-vFace.y);
 float shine=clamp(.19*broad+.98*mainLight+.72*windowLight,0.,1.);
 outgoingLight=vec3(.48,.58,.64)*(.24+fres)+vec3(.97,.95,.92)*shine*1.68+totalSpecular*.52;
 diffuseColor.a=visible*fine*min(.96,.122+.25*fres+shine);
`
function sampleY(ids: number[], x: number, points: Float32Array) {
  const local = (i: number) => Math.abs(points[ids[i] * 3])
  if (x <= local(0)) return points[ids[0] * 3 + 1]
  for (let i = 1; i < ids.length; i++) {
    if (x > local(i)) continue
    const t = (x - local(i - 1)) / Math.max(0.00001, local(i) - local(i - 1))
    return THREE.MathUtils.lerp(points[ids[i - 1] * 3 + 1], points[ids[i] * 3 + 1], t)
  }
  return points[ids.at(-1)! * 3 + 1]
}
/** A continuous meniscus and a separate lash fan, both rebuilt only from
 * the current lid rings. No head texture is projected onto the eyeball. */
function lidStrips(pack: Pack, head: THREE.Bone) {
  const h = pack.h
  const faces: number[] = [],
    paths: ((p: Float32Array, j: THREE.Vector3, blink: number) => void)[] = []
  const points: number[] = []
  let cursor = 0
  function vertex() {
    const n = points.length / 3
    points.push(0, 0, 0)
    return n
  }
  const tear = new THREE.MeshPhysicalMaterial({
    color: 0xab7771,
    transparent: true,
    opacity: 0.53,
    depthWrite: false,
    roughness: 0.13,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
    side: THREE.DoubleSide,
  })
  const liner = new THREE.MeshStandardMaterial({
    color: 0x180c0b,
    roughness: 0.61,
    side: THREE.DoubleSide,
  })
  const geometry = new THREE.BufferGeometry()
  const slot = (id: number) => {
    geometry.addGroup(cursor, faces.length - cursor, id)
    cursor = faces.length
  }
  const v = new THREE.Vector3(),
    u = new THREE.Vector3(),
    w = new THREE.Vector3()
  const get = (p: Float32Array, i: number, j: THREE.Vector3) => v.fromArray(p, 3 * i).sub(j)
  let coords: Float32Array
  for (const ids of h.lower) {
    const base = points.length / 3
    for (let i = 0; i < ids.length; i++) {
      const a = vertex(),
        b = vertex(),
        c = vertex()
      if (i) faces.push(a - 3, b - 3, a, b - 3, b, a, b - 3, c - 3, b, c - 3, c, b)
    }
    paths.push((p, j, blink) => {
      ids.forEach((id, i) => {
        const q = get(p, id, j),
          t = Math.sin((i * Math.PI) / (ids.length - 1)),
          y = q.y,
          z = q.z
        const n = 3 * (base + i * 3)
        const height = (0.000075 + 0.000285 * t) * (1 - blink)
        q.setY(y - 0.000085)
          .setZ(z + 0.000045)
          .toArray(coords, n)
        q.setY(y + height * 0.55)
          .setZ(z + 0.00039)
          .toArray(coords, n + 3)
        q.setY(y + height)
          .setZ(z + 0.000075)
          .toArray(coords, n + 6)
      })
    })
  }
  slot(0)
  for (const [side, ids] of h.upper.entries()) {
    const dir = side === 0 ? 1 : -1
    const base = points.length / 3
    for (let i = 0; i < ids.length; i++) {
      const a = vertex(),
        b = vertex()
      if (i) faces.push(a - 2, b - 2, a, b - 2, b, a)
    }
    paths.push((p, j) => {
      ids.forEach((id, i) => {
        const q = get(p, id, j)
        const n = 3 * (base + i * 2)
        q.z += 0.00073
        q.toArray(coords, n)
        q.y += 0.00053 + (0.00081 * i) / (ids.length - 1)
        q.toArray(coords, n + 3)
      })
    })
    for (let strand = 0; strand < 49; strand++) {
      const t = (strand + 0.05) / 49.1
      const k = t * (ids.length - 1),
        i = Math.floor(k)
      const a = vertex(),
        b = vertex(),
        c = vertex(),
        d = vertex(),
        e = vertex()
      faces.push(a, b, c, b, d, c, c, d, e)
      paths.push((p, j, blink) => {
        const q = u.copy(get(p, ids[i], j)).lerp(get(p, ids[i + 1], j), k - i)
        const len = (0.0027 + 0.0057 * Math.sin(t * 2.42)) * (0.87 + 0.13 * Math.sin(strand * 117.9))
        q.z += 0.00056
        q.x -= 0.000197
        q.toArray(coords, 3 * a)
        q.x += 0.000394
        q.toArray(coords, 3 * b)
        w.set(
          dir * (t * 0.85 - 0.2 + 0.13 * Math.cos(strand * 65.5)),
          0.43 - 0.95 * blink,
          0.91,
        ).multiplyScalar(len)
        q.addScaledVector(w, 0.56)
        q.toArray(coords, 3 * c)
        q.x -= 0.000218
        q.toArray(coords, 3 * d)
        q.addScaledVector(w, 0.44)
        q.y += len * (0.51 - blink * 0.35)
        q.toArray(coords, 3 * e)
      })
    }
  }
  slot(1)
  coords = new Float32Array(points)
  const attr = new THREE.BufferAttribute(coords, 3).setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('position', attr)
  geometry.setIndex(faces)
  const mesh = new THREE.Mesh(geometry, [tear, liner])
  mesh.frustumCulled = false
  mesh.name = 'Lacrimal film & lid margins'
  head.add(mesh)
  return {
    update(p: Float32Array, j: THREE.Vector3, blink: number) {
      for (const path of paths) path(p, j, blink)
      attr.needsUpdate = true
      geometry.computeVertexNormals()
      tear.opacity = 0.64 * (1 - blink)
    },
    visible(fine: boolean) {
      tear.visible = fine
    },
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      tear.dispose()
      liner.dispose()
    },
  }
}
export function eyes(pack: Pack, head: THREE.Bone, bindHead: THREE.Matrix4, fine: { value: number }) {
  const irisColor = new THREE.Color()
  const samples = Array.from({ length: 26 }, () => new THREE.Vector3())
  const uniforms = {
    bindHead: { value: bindHead },
    irisColor: { value: irisColor },
    fine,
    rimSamples: { value: samples },
  }
  const eye = patch(
    new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.49, specularIntensity: 0.29 }),
    'iris',
    uniforms,
    (s) => s.replace('#include <map_fragment>', irisSurface),
    optical,
  )
  const cornea = patch(
    new THREE.MeshPhysicalMaterial({
      color: 0x070707,
      roughness: 0.073,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      clearcoat: 1,
      clearcoatRoughness: 0.048,
      ior: 1.376,
    }),
    'cornea',
    uniforms,
    (s) => s.replace('#include <opaque_fragment>', wetSurface + '\n#include <opaque_fragment>'),
    optical,
  )
  const strips = lidStrips(pack, head)
  function update(p: Float32Array, j: THREE.Vector3, blink: number) {
    for (let k = 0; k < 2; k++) {
      const lower = pack.h.lower[k],
        upper = pack.h.upper[k]
      const left = Math.abs(p[3 * lower[0]]),
        right = Math.abs(p[3 * upper.at(-1)!])
      for (let n = 0; n <= 12; n++) {
        const x = left + ((right - left) * n) / 12
        samples[k * 13 + n].set(x, sampleY(lower, x, p), sampleY(upper, x, p))
      }
    }
    strips.update(p, j, blink)
  }
  return {
    materials: { eye, cornea },
    update,
    paint(color: string) {
      irisColor.set(color)
      cornea.visible = fine.value > 0
      strips.visible(cornea.visible)
    },
    dispose: strips.dispose,
  }
}
