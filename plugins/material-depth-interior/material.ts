import * as T from 'three'
import { ensureTools } from '../../src/plugins/activation'
import { plugins } from '../../src/plugins/runtime'
import { openRoom } from './archive'
import { readPack } from './store'
import { interiorShader } from './interior'

async function textures(uri: string) {
  await ensureTools(['assembly'])
  if (!plugins.affordances.get('depth-interior')) throw Error('请先启用窗景插件。')
  const { meta, colour, depth, guide } = await openRoom(await readPack(uri), uri)
  const { width, height } = meta
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(colour)]))
  const pixels = new Uint8Array(25 * width * height * 4)
  try {
    if (bitmap.width !== width * 5 || bitmap.height !== height * 5) throw Error('内景图集大小不符')
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const pen = canvas.getContext('2d', { willReadFrequently: true })!
    for (let i = 0; i < 25; i++) {
      pen.drawImage(
        bitmap,
        (i % 5) * width,
        Math.floor(i / 5) * height,
        width,
        height,
        0,
        0,
        width,
        height,
      )
      pixels.set(pen.getImageData(0, 0, width, height).data, i * width * height * 4)
    }
  } finally {
    bitmap.close()
  }
  const colourMap = new T.DataArrayTexture(pixels, width, height, 25)
  colourMap.colorSpace = T.SRGBColorSpace
  colourMap.generateMipmaps = true
  colourMap.minFilter = T.LinearMipmapLinearFilter
  colourMap.magFilter = T.LinearFilter
  const depthMap = new T.DataArrayTexture(depth, width, height, 25)
  depthMap.format = T.RGFormat
  depthMap.magFilter = depthMap.minFilter = T.NearestFilter
  const field = new T.Data3DTexture(guide, 96, 96, 96)
  field.format = T.RedFormat
  field.magFilter = field.minFilter = T.LinearFilter
  for (const t of [colourMap, depthMap, field]) {
    t.unpackAlignment = 1
    t.needsUpdate = true
  }
  return {
    colourMap,
    depthMap,
    field,
    meta,
    dispose() {
      colourMap.dispose()
      depthMap.dispose()
      field.dispose()
    },
  }
}
const active = new Map<string, { loading: ReturnType<typeof textures>; count: number }>()
export function roomLease(uri: string) {
  let slot = active.get(uri)
  if (!slot) {
    slot = { loading: textures(uri), count: 0 }
    active.set(uri, slot)
  }
  slot.count++
  let released = false
  return {
    ready: slot.loading,
    dispose() {
      if (released) return
      released = true
      if (--slot!.count === 0) {
        active.delete(uri)
        void slot!.loading.then(
          (t) => t.dispose(),
          () => {},
        )
      }
    },
  }
}
export function newPane(t: Awaited<ReturnType<typeof textures>>, exposure = 1, reflectivity = 0.17) {
  const material = new T.ShaderMaterial({
    name: t.meta.uri,
    glslVersion: T.GLSL3,
    side: T.DoubleSide,
    // The shader already composites glass and its room into one opaque
    // sample. Queue it with glass so unrelated transmissive panes cannot
    // force the ray marcher through a second full-screen refraction pass.
    transparent: true,
    forceSinglePass: true,
    depthWrite: true,
    toneMapped: false,
    uniforms: {
      roomColour: { value: t.colourMap },
      roomDepth: { value: t.depthMap },
      roomGuide: { value: t.field },
      roomSize: { value: new T.Vector3(...t.meta.size) },
      roomRange: { value: t.meta.size[2] },
      brightness: { value: exposure },
      reflectivity: { value: reflectivity },
      radiance: { value: null },
      useReflection: { value: false },
    },
    vertexShader: `
     out vec2 pane;out vec3 n;out vec3 delta;
     void main(){
       pane=vec2(uv.x,1.-uv.y);
       vec4 p=modelMatrix*vec4(position,1.);
       n=normalize(mat3(modelMatrix)*normal);
       delta=p.xyz-cameraPosition;
       gl_Position=projectionMatrix*viewMatrix*p;
     }`,
    fragmentShader:
      interiorShader +
      `
     uniform samplerCube radiance;
     uniform bool useReflection;
     uniform float brightness,reflectivity;
     in vec2 pane;in vec3 n;in vec3 delta;
     layout(location=0) out highp vec4 finalColour;
     #define gl_FragColor finalColour
     void main(){
       vec2 dx=dFdx(pane),dy=dFdy(pane);
       vec3 ax=dFdx(delta),ay=dFdy(delta);
       float det=dx.x*dy.y-dy.x*dx.y;
       vec3 right=normalize((ax*dy.y-ay*dx.y)*sign(det));
       vec3 up=normalize((ax*dy.x-ay*dx.x)*sign(det));
       vec3 view=normalize(delta);
       vec3 dir=vec3(dot(view,right),dot(view,up),abs(dot(view,n)));
       vec2 texels=vec2(textureSize(roomColour,0).xy);
       float level=max(0.,log2(max(length(dx*texels),length(dy*texels)))-.4);
       vec3 light=interior(pane,dir,level).rgb;
       vec3 sky=reflect(view,normalize(n));
       vec3 env=mix(vec3(.16,.115,.085),vec3(.52,.69,.9),smoothstep(-.3,.56,sky.y));
       if(useReflection){
         env=textureLod(radiance,sky,1.5).rgb;
         env=env/(env+.82);
       }
       float amount=reflectivity*(.31+2.25*pow(1.-dir.z,4.));
       finalColour=vec4(mix(light*brightness,env,clamp(amount,0.,.63)),1.);
       #include <colorspace_fragment>
     }`,
  })
  material.onBeforeRender = (_r, scene) => {
    const map = scene.environment as T.CubeTexture | null
    material.uniforms.useReflection.value = !!map?.isCubeTexture
    material.uniforms.radiance.value = map?.isCubeTexture ? map : null
  }
  return material
}

/** The batch owns its material, panes from the same room share their 3 textures. */
export function paneCoordinates(geometry: T.BufferGeometry, aspect: number) {
  const p = geometry.getAttribute('position'),
    n = geometry.getAttribute('normal'),
    uv = geometry.getAttribute('uv')
  const planes = new Map<string, { xx: number[]; origin: T.Vector3; indices: number[] }>()
  for (let i = 0; i + 5 < p.count; i += 6) {
    const a = new T.Vector3().fromBufferAttribute(p, i)
    const b = new T.Vector3().fromBufferAttribute(p, i + 1)
    const c = new T.Vector3().fromBufferAttribute(p, i + 2)
    const axis = c.sub(a).normalize(),
      up = b.sub(a).normalize().negate()
    const normal = new T.Vector3().fromBufferAttribute(n, i)
    const key = [
      ...normal.toArray(),
      ...up.toArray(),
      a.dot(normal),
      a.dot(up),
      a.distanceTo(new T.Vector3().fromBufferAttribute(p, i + 1)),
    ]
      .map((v) => Math.round(v * 500))
      .join('/')
    const group = planes.get(key) ?? { origin: a, xx: [], indices: [] }
    for (let k = 0; k < 6; k++) {
      const point = new T.Vector3().fromBufferAttribute(p, i + k)
      group.xx.push(point.dot(axis))
      group.indices.push(i + k)
    }
    planes.set(key, group)
  }
  for (const g of planes.values()) {
    const min = Math.min(...g.xx),
      w = Math.max(...g.xx) - min
    const h = g.origin.distanceTo(new T.Vector3().fromBufferAttribute(p, g.indices[1]))
    const ratio = w / h / aspect
    if (w < 1e-5 || h < 1e-5) continue
    // One continuous aperture, including the unlit gaps hidden by mullions.
    g.indices.forEach((k, i) =>
      uv.setXY(
        k,
        0.5 + ((g.xx[i] - min) / w - 0.5) * Math.min(1, ratio),
        0.5 + (uv.getY(k) - 0.5) * Math.min(1, 1 / ratio),
      ),
    )
  }
  uv.needsUpdate = true
}
export async function cover(
  mesh: T.Mesh<T.BufferGeometry, T.Material>,
  uri: string,
  exposure: number | undefined,
  reflection: number | undefined,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const lease = roomLease(uri)
  let material: T.ShaderMaterial | undefined
  const dispose = () => {
    lease.dispose()
    material?.dispose()
  }
  signal.addEventListener('abort', dispose, { once: true })
  try {
    const t = await lease.ready
    signal.throwIfAborted()
    paneCoordinates(mesh.geometry, t.meta.windowAspect)
    mesh.material = material = newPane(t, exposure, reflection)
    mesh.userData.interior = {
      uri,
      status: 'ready',
      quality: t.meta.quality,
      source: t.meta.sourceWorldIrDigest,
    }
  } catch (e) {
    signal.removeEventListener('abort', dispose)
    dispose()
    throw e
  }
}
