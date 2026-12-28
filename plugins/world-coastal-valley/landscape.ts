import * as THREE from 'three'
import { readWorldResource } from '../../src/composer/world-resources'
import { decodeImage, loadImageBatch } from '../../src/studio/world-assets'
import type { WorldContext } from '../../src/plugins/types'
import { aerialPerspective, type CoastalUniforms } from './uniforms'

const { smoothstep: smooth } = THREE.MathUtils
export const seaLevel = -1.6
export const scans = ['withered_grass', 'dry_ground_01', 'rock_face_03'].flatMap((name) =>
  ['', '-disp'].map((suffix) => '/plugins/world-coastal-valley/' + name + suffix + '.webp'),
)
export type AddMesh = (g: THREE.BufferGeometry, m: THREE.Material, name: string) => THREE.Mesh
const hill = (x: number, z: number, w: number, d: number, h: number) =>
  h * Math.exp(-((x / w) ** 2 + (z / d) ** 2))

// The bluff rolls up away from the open end of the deck. There is no hidden
// collision plane: roots, the rendered surface and the walker use the same relief.
export function elevation(x: number, z: number) {
  const u = x + 1.8 * Math.sin(z * 0.23) + 0.63 * Math.sin(z * 0.62 + x * 0.21)
  const v = z + 1.75 * Math.sin(x * 0.3)
  const rough =
    Math.sin(0.78 * u + v * 0.36) * 0.42 +
    Math.sin(1.77 * u - v * 0.54) * 0.24 +
    Math.sin(1.36 * v + 0.2 * u) * 0.32 +
    Math.sin(u * 0.53 - v * 0.46) * 0.49 +
    Math.sin(3.14 * u + 2.63 * v) * 0.12
  const ridge = Math.max(
    hill(u + 31, v + 23, 16, 19, 13),
    hill(u + 46, v + 44, 24, 21, 21),
    hill(u - 37, v + 38, 17, 17, 15),
    hill(u - 45, v + 12, 18, 21, 12),
    hill(u - 59, v + 65, 30, 22, 19),
    hill(u + 12, v + 22, 7, 10, 7.2),
    hill(u + 30, v - 11, 18, 22, 12),
    hill(u - 38, v - 23, 19, 20, 14),
    hill(u + 12, v - 46, 27, 23, 13),
    hill(u - 17, v - 49, 25, 26, 16),
    hill(u + 23, v + 83, 29, 16, 13),
    hill(u - 26, v + 96, 25, 23, 16),
    hill(u + 66, v + 88, 28, 23, 25),
    hill(u - 6, v + 123, 54, 23, 25),
  )
  // A second, much more distant watershed appears through the saddle. Keep
  // its lowest elevations below the bay and all of the walkable foreground.
  const divide =
    z < -54
      ? Math.max(
          hill(u + 65, v + 93, 31, 16, 29),
          hill(u + 44, v + 104, 25, 19, 26),
          hill(u + 25, v + 98, 17, 14, 22),
          hill(u - 7, v + 109, 28, 19, 27),
          hill(u - 31, v + 95, 22, 19, 26),
        )
      : 0
  const ridgeHeight = Math.max(ridge, divide)
  const mountain = seaLevel - 5.1 + ridgeHeight + rough * smooth(ridgeHeight, 2, 12)
  const cape = Math.hypot((x + 5) / 2.3, (z + 12) / 2.65) + 0.07 * rough
  const island = -0.16 - 5 * smooth(cape, 0.68, 1.27)
  const east = smooth(x, 6, 13)
  const west = 1 - smooth(x, -8, 1)
  const edge = 4.1 - (11.5 + 1.1 * Math.sin(0.33 * x)) * east - (5.6 + 0.5 * rough) * west
  const offshore = smooth(edge - z + 0.21 * rough, -1.1, 4.1)
  const dist = Math.hypot(Math.max(-1 - x, 0, x - 9), Math.max(0, z - 5))
  const brow =
    0.12 * Math.max(0, z - 5) +
    0.076 * Math.max(0, x - 9) +
    hill(x - 21, z - 6, 6.3, 8.5, 1.12) +
    hill(x + 10, z - 9, 7.5, 10, 1.5) +
    0.27 * Math.sin(0.33 * x + 0.23 * z) +
    0.19 * Math.sin(0.56 * z - 0.14 * x) +
    0.058 * rough
  const meadow =
    -0.044 +
    smooth(dist, 0, 2.35) * brow -
    6 * offshore -
    6 * smooth(Math.abs(x - 5) + 0.35 * rough, 25, 35) -
    9 * smooth(z, 26, 36)
  if (x >= -1 && x <= 9 && z >= -8 && z <= 5) return Math.max(-4, Math.min(-0.044, meadow))
  if (x >= 9.1 && x <= 13 && z <= -8.5 && z >= -11.8) return Math.min(-0.2, Math.max(meadow, mountain))
  return Math.max(meadow, mountain, island)
}

export function groundHeight(x: number, z: number) {
  if (x >= -1 && x <= 9 && z >= -8 && z <= 5) return 0
  if (
    (x >= -5.6 && x <= 0 && z >= -8.9 && z <= -6.7) ||
    (x >= -5.55 && x <= -3.7 && z >= -12.8 && z <= -7)
  )
    return 0
  if (x >= 7.5 && z < -7.5 && z > -11.55 && x < 12.9) return 0.29 * smooth(x, 7.6, 10)
  return Math.max(seaLevel, elevation(x, z))
}

// A winding, lightly worn route. High grass on either side is fully walkable.
export const trail = (x: number, z: number) =>
  Math.abs(z - (6.9 + 0.49 * (x - 4) + 1.36 * Math.sin(0.48 * x))) * 0.88 + Math.max(0, 3 - x)
export function growing(x: number, z: number) {
  return !(x > -1.12 && x < 9.12 && z < 5.12) && !(x > -6 && x < 13 && z < -6)
}

const surface = /* glsl */ `
  uniform sampler2D sod, sodHeight, soil, soilHeight, stone, stoneHeight;
  uniform bool mapped;
  uniform vec3 uMist,uSun;
  uniform sampler2D canopy;
  uniform float uGold, uStorm, uDay, uFlash;
  varying vec3 vCoast, vSlope;
  ${aerialPerspective}
  float dice(vec2 p){
    vec3 h=fract(p.xyx*vec3(.1031,.1030,.0973));
    h+=dot(h,h.yzx+33.33);
    return fract((h.x+h.y)*h.z);
  }
  // One of sixteen offsets and a quarter turn per anchor. Explicit gradients
  // keep the hardware from choosing a blurry mip across a lattice boundary.
  vec4 patchAt(sampler2D albedo,sampler2D relief,vec2 p,vec2 cell,vec2 dx,vec2 dy){
    float m=floor(16.*dice(cell+3.1));
    vec2 offset=vec2(mod(m,4.),floor(m*.25))*.25;
    float angle=1.57079633*floor(4.*dice(cell+11.9));
    float s=sin(angle),c=cos(angle);
    mat2 rot=mat2(c,s,-s,c);
    vec2 uv=rot*p+offset;
    return vec4(textureGrad(albedo,uv,rot*dx,rot*dy).rgb,textureGrad(relief,uv,rot*dx,rot*dy).r);
  }
  vec4 antiRepeat(sampler2D albedo,sampler2D relief,vec2 p,vec2 dx,vec2 dy){
    vec2 b=floor(p), w=smoothstep(.19,.81,fract(p));
    return mix(mix(patchAt(albedo,relief,p,b,dx,dy),patchAt(albedo,relief,p,b+vec2(1,0),dx,dy),w.x),
               mix(patchAt(albedo,relief,p,b+vec2(0,1),dx,dy),patchAt(albedo,relief,p,b+1.,dx,dy),w.x),w.y);
  }
  vec4 coastSample(vec3 p) {
    vec2 uv=p.xz;
    vec3 side=abs(normalize(vSlope));
    float hill=1.-normalize(vSlope).y;
    float contour=.45*sin(p.x*.56+p.z*.79)+.31*sin(p.x*2.1-p.z*.8)+.24*cos(p.z*2.4+p.x*.41);
    float altitude=p.y+.39*contour;
    float shore=1.-smoothstep(-1.4,-.58,altitude);
    float track=abs(p.z-6.9-.49*(p.x-4.)-1.36*sin(.48*p.x))*.88+max(0.,3.-p.x);
    float wear=(1.-smoothstep(.12,.84,track+.12*contour))*.72;
    float outcrop=smoothstep(.07,.32,hill+.102*contour+.06*smoothstep(5.,14.,altitude));
    vec4 grass=vec4(.26,.215,.096,.5);
    vec4 dirt=vec4(.26,.165,.098,.5);
    vec4 rock=vec4(.18,.165,.137,.5);
    // Derivatives must be evaluated in uniform control flow. Skip a texture
    // family entirely when its blend weight is zero, including far cliffs.
    vec3 dx=dFdx(p),dy=dFdy(p);
    if(mapped){
      grass=antiRepeat(sod,sodHeight,uv*.31,dx.xz*.31,dy.xz*.31);
      if(max(wear,shore)>0.) dirt=antiRepeat(soil,soilHeight,uv*.275,dx.xz*.275,dy.xz*.275);
      if(outcrop>0.){
        float slope=smoothstep(.12,.78,1.-side.y);
        if(slope<1.) rock=antiRepeat(stone,stoneHeight,uv*.211,dx.xz*.211,dy.xz*.211);
        if(slope>0.){
          vec4 scarp=antiRepeat(stone,stoneHeight,p.xy*.239,dx.xy*.239,dy.xy*.239);
          vec4 rib=antiRepeat(stone,stoneHeight,p.zy*.239,dx.zy*.239,dy.zy*.239);
          rock=mix(rock,mix(scarp,rib,smoothstep(-.42,.42,side.x-side.z)),slope);
        }
      }
    }
    float lush=smoothstep(.8,8.,altitude+contour*1.35+2.7*sin(.22*p.z+.13*p.x));
    float grain=dot(grass.rgb,vec3(.27,.56,.17));
    grass.rgb=mix(vec3(.245,.181,.075),vec3(.078,.104,.043),lush)*clamp(grain*2.45,.15,1.8);
    grass.rgb*=mix(.52,1.,wear);
    grass.rgb*=.74+.24*contour+.29*grass.a;
    dirt.rgb=mix(dirt.rgb*vec3(1.28,1.09,.94),dirt.rgb*vec3(1.75,1.74,1.65),shore);
    rock.rgb=mix(rock.rgb,vec3(dot(rock.rgb,vec3(.3,.5,.2))),.29)*.95;
    rock.rgb*=clamp(.85+1.7*(rock.a-.43)+.35*contour,.15,2.);
    rock.rgb=mix(rock.rgb,grass.rgb*.7,smoothstep(.41,.71,grass.a+.09*contour)*.56);
    return mix(mix(grass,dirt,max(wear,shore)),rock,outcrop);
  }`

export function addGround(
  add: AddMesh,
  ctx: WorldContext,
  uniforms: CoastalUniforms,
  mobile: boolean,
  canopy: THREE.DataTexture,
) {
  // Dense around the walker, coarser toward the horizon. Shared normals remove
  // faceting without forcing the whole coast to pay for a quarter-metre grid.
  const steps = ctx.softwareRenderer ? 126 : mobile ? 254 : 356
  const geometry = new THREE.PlaneGeometry(2, 2, steps, steps).rotateX(-Math.PI / 2)
  const positions = geometry.getAttribute('position')
  const warp = (v: number) => v * (45 + Math.abs(v) ** 3 * 103)
  for (let i = 0; i < positions.count; i++) {
    const x = warp(positions.getX(i)) + 3.5,
      z = warp(positions.getZ(i)) - 0.5
    positions.setXYZ(i, x, elevation(x, z), z)
  }
  geometry.computeVertexNormals()
  const material = new THREE.MeshStandardMaterial({ fog: false, roughness: 0.96 })
  const names = ['sod', 'sodHeight', 'soil', 'soilHeight', 'stone', 'stoneHeight']
  const textures = scans.map((_, i) => {
    const t = new THREE.Texture()
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    if (i % 2 === 0) t.colorSpace = THREE.SRGBColorSpace
    return t
  })
  const mapped = { value: false }
  let disposed = false
  if (typeof document !== 'undefined') {
    void loadImageBatch(
      scans.map(async (path) => decodeImage(await readWorldResource(path), mobile ? 512 : 1024)),
    )
      .then((images) => {
        for (const [i, image] of images.entries()) {
          if (disposed || ctx.signal.aborted) {
            if ('close' in image) image.close()
            continue
          }
          textures[i].image = image
          textures[i].needsUpdate = true
        }
        if (!disposed && !ctx.signal.aborted) {
          mapped.value = true
          ctx.request()
        }
      })
      .catch((e: unknown) => {
        if (!disposed && !ctx.signal.aborted) ctx.error?.(String(e))
      })
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { mapped, canopy: { value: canopy } })
    names.forEach((name, i) => {
      shader.uniforms[name] = { value: textures[i] }
    })
    shader.vertexShader =
      'varying vec3 vCoast,vSlope;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n vCoast=position; vSlope=normal;',
      )
    shader.fragmentShader =
      surface +
      '\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          'vec4 ground=coastSample(vCoast); diffuseColor.rgb*=ground.rgb;',
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
        vec3 r1=cross(dy,normal), r2=cross(normal,dx);
        float det=dot(dx,r1);
        vec3 gradient=dFdx(ground.a)*r1+dFdy(ground.a)*r2;
        normal=normalize(abs(det)*normal-sign(det)*.019*gradient);`,
        )
        .replace(
          '#include <opaque_fragment>',
          `
        float detail=clamp((ground.a-.39)*.95+.87,.32,1.64);
        vec2 cover=(vCoast.xz+vec2(80.,96.))/160.;
        vec2 drift=uSun.xz*(1.4/max(.32,uSun.y))/160.;
        float crown=texture2D(canopy,cover).r;
        float shade=texture2D(canopy,cover+drift*.51).r;
        float shadow=clamp(.81*crown+.46*shade+.19*texture2D(canopy,cover+drift).r,0.,1.);
        outgoingLight*=detail*mix(vec3(1.),vec3(.104,.157,.188),shadow);
        outgoingLight+=vec3(.006,.014,.017)*crown*uDay;
        outgoingLight=airborne(outgoingLight,vCoast);
        #include <opaque_fragment>`,
        )
  }
  const mesh = add(geometry, material, 'coastal-terrain')
  // Let opaque blades and buildings reject covered terrain fragments early.
  mesh.renderOrder = 10
  mesh.receiveShadow = true
  return {
    ready: () => mapped.value,
    dispose() {
      disposed = true
      for (const t of textures) {
        if (typeof ImageBitmap !== 'undefined' && t.image instanceof ImageBitmap) t.image.close()
        t.dispose()
      }
    },
  }
}
