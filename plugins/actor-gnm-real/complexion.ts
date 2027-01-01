import * as THREE from 'three'
import type { finishValues } from './finish'
import type { ActorLook } from '../../src/composer/appearance'
import { realize } from './customize'
import type { Pack } from './pack'

/** Periodic dermis tile. Each pore is a depression with a slight raised rim.
 * RG holds the tangent normal, B the oil film roughness, A cavity visibility. */
export function poreMap(size = 512) {
  let seed = 941
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const h = new Float32Array(size * size),
    cavity = h.slice()
  const idx = (i: number, j: number) => ((j + size) % size) * size + ((i + size) % size)
  for (let n = 0; n < h.length; n++) h[n] = (random() - 0.5) * 0.12
  for (let n = 0; n < (size * size) / 29; n++) {
    const px = random() * size,
      py = random() * size,
      r = 0.56 + random() * 1.12,
      f = 0.29 + 0.7 * random()
    const sy = 0.78 + random() * 0.68
    for (let j = Math.floor(py) - 4; j <= py + 4; j++)
      for (let i = Math.floor(px) - 4; i <= px + 4; i++) {
        const id = idx(i, j),
          d = ((i - px) ** 2 + ((j - py) * sy) ** 2) / (r * r)
        const v = Math.exp(-d)
        h[id] += f * (0.19 * Math.exp(-d * 0.31) - 0.86 * v)
        cavity[id] = Math.max(cavity[id], v * f)
      }
  }
  const out = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = idx(x, y)
      const dx = h[idx(x - 1, y)] - h[idx(x + 1, y)],
        dy = h[idx(x, y - 1)] - h[idx(x, y + 1)]
      const len = 1 / Math.hypot(dx, dy, 1)
      out[4 * i] = Math.round((dx * len * 0.5 + 0.5) * 255)
      out[4 * i + 1] = Math.round((dy * len * 0.5 + 0.5) * 255)
      out[4 * i + 2] = Math.min(255, Math.round(89 + random() * 61 + 75 * cavity[i]))
      out[4 * i + 3] = Math.round(255 - 91 * cavity[i])
    }
  const t = new THREE.DataTexture(out, size, size)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.generateMipmaps = true
  t.needsUpdate = true
  return t
}
type Uniforms = Record<string, { value: unknown }>
const common = `
varying vec4 vDermis;
varying vec2 vAtlas;
varying vec3 vRest;
varying vec3 vTemplate;
varying vec3 vFace;
`
/** The pre-skinned coordinate keeps an individual pore attached to the
 * skin. vFace is expressed in the animated head's rest space for lid clips. */
export function patch(
  m: THREE.MeshPhysicalMaterial,
  key: string,
  uniforms: Uniforms,
  body: (shader: string) => string,
  header = '',
) {
  m.customProgramCacheKey = () => 'gnr1/' + key
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader =
      common +
      'attribute vec4 dermis; attribute vec3 templatePoint; uniform mat4 bindHead;\n' +
      s.vertexShader.replace(
        '#include <skinning_vertex>',
        `#include <skinning_vertex>
    vDermis=dermis;vAtlas=uv;vRest=position;vTemplate=templatePoint;
    vFace=(bindHead*vec4(transformed,1.0)).xyz;`,
      )
    s.fragmentShader = common + header + '\n' + body(s.fragmentShader)
  }
  return m
}
const skinUniforms = `
uniform sampler2D referenceFace;
uniform sampler2D micro;
uniform vec3 complexion;
uniform vec3 lipstick;
uniform vec3 finishFilm;
uniform vec3 roots;
uniform float fine;
`
const skinColor = `
  vec3 tint = texture2D(referenceFace,vAtlas).rgb;
  float imageMask = vDermis.b;
  // GNR1 stores skin / vermilion / mouth lining as (A,B) = (128,255),
  // (245,255), (0,0). A alone cannot distinguish the two sides of the rim.
  // Decode their barycentric weights in the neutral mouth patch (mm).
  vec3 oral=(vTemplate-vec3(0.,1.533,.12))*1000.;
  float mouth=smoothstep(-13.,-5.,oral.z)*(1.-smoothstep(21.5,27.,abs(oral.x)))
    *(1.-smoothstep(10.,14.,abs(oral.y)));
  float red=clamp((255.*vDermis.a-128.*imageMask)/117.,0.,1.);
  float corner=smoothstep(16.,21.5,abs(oral.x));
  float coverage=mouth*smoothstep(.01,.97,red+1.-imageMask)*(1.-.47*corner);
  float cavity=mix(smoothstep(.05,.46,vDermis.a),smoothstep(.03,1.,imageMask),mouth);
  // The measured cavity channel follows the inner roll as the mouth moves.
  float fold=1.-smoothstep(.14,.87,vDermis.r);
  float lip=coverage*cavity*(1.-fold)*(1.-.52*corner);
  // The original portrait supplies detailed albedo. Suppress broad baked
  // illumination before re-lighting it; preserve eyelash, brow and lip detail.
  vec3 intrinsic = clamp(tint / vec3(.753,.516,.440),.012,1.65);
  intrinsic = mix(intrinsic,pow(intrinsic,vec3(.78)),.30);
  vec3 base = complexion*mix(vec3(1.),intrinsic,imageMask);
  // The flat portrait has a different smile. Remove its baked crease and
  // colour boundary together, keeping the shape, pore field and live light.
  base=mix(base,complexion*vec3(.885,.782,.728),mouth);
  vec3 tissue=complexion*vec3(.78,.23,.225);
  vec3 pigment=mix(tissue,lipstick,finishFilm.z);
  base=mix(base,pigment*(1.-.49*fold)*(1.-.16*corner),coverage);
  // Rest-space zones stay attached to the same tissue through identity,
  // blink and head movement. The lid crease is above the curved lash line.
  vec3 zone=1000.*(vTemplate-vec3(0.,1.6,.034));
  float orbitX=abs(zone.x)-30.;
  float mask=1.-smoothstep(11.,16.8,abs(orbitX));
  float crease=zone.y-(7.48-.018*orbitX*orbitX+.071*orbitX);
  float creaseShadow=exp(-abs(crease)*1.32)*mask;
  float lidVelvet=exp(-abs(crease+2.1)*.37)*mask;
  float cheek=exp(-dot((abs(zone.xy)-vec2(43.,22.))/vec2(24.,18.),(abs(zone.xy)-vec2(43.,22.))/vec2(24.,18.)))*step(zone.y,0.);
  float oilZone=exp(-abs(zone.x)*.068)*smoothstep(-58.,-9.,zone.y);
  float layers=fine*imageMask;
  base*=1.-layers*(creaseShadow*.44+lidVelvet*.18);
  base*=mix(vec3(1.),vec3(1.05,.774,.772),layers*cheek);
  float edgeLight=exp(-abs(crease-.87)*1.1)*mask;
  base+=layers*edgeLight*.055;

  float blush=vDermis.g;
  float ambientCavity=mix(.48,1.,vDermis.r);
  float temples=smoothstep(.62,.92,abs(vAtlas.x-.515)*3.);
  float hairShadow=(1.-smoothstep(.102,.265,vAtlas.y))*(1.-temples*.55);
  ambientCavity*=1.-fine*(.21*hairShadow+.12*temples)*imageMask;
  // Rest metric, two overlapping oblique projections with different periods.
  vec2 dermalUv=(vRest.xy+vec2(vRest.z*.37,-vRest.z*.31))*27.;
  vec4 pore=texture2D(micro,dermalUv);
  // Stretch the existing micro field along the lip roll. The template
  // coordinate pins fine creases to tissue through smiles and speech.
  vec2 creaseUv=oral.xy*vec2(.012,.0021);
  creaseUv.x+=.0023*sin(oral.x*.91+oral.y*.5)+oral.x*oral.y*.00013;
  vec4 grain=texture2D(micro,mix(mat2(.72,.64,-.64,.72)*dermalUv*.62,creaseUv,mouth));
  base*=1.+fine*coverage*((grain.a-.97)*.31+(grain.b-.48)*.26);
  base*=1.+fine*((grain.b-.48)*.072+(pore.a-.979)*.43);
  base*=mix(vec3(1.),vec3(1.036,.886,.86),blush*fine);
  vec3 lining=mix(vec3(.10,.032,.024),vec3(.042,.005,.008),mouth);
  diffuseColor.rgb=mix(lining,base,cavity)*mix(1.,ambientCavity,fine);
  // Pigmented vellus roots on the actual scalp, tangent to the sweep.
  vec3 q=(vTemplate-vec3(0.,1.60,.034))*1000.;
  float az=atan(abs(q.x)*1.25,q.z);
  float edge=52.-48.*smoothstep(.47,1.32,az)+1.*sin(6.*az)-1.4*cos(9.*az);
  float hairMetric=q.y-edge;
  float wisps=(grain.b-.5)*1.8+(pore.b-.45)*1.5;
  float strands=1.2*(grain.b-.5)+.9*wisps;
  float templesMask=1.-smoothstep(1.34,1.56,az);
  float rootMask=smoothstep(-8.,6.,hairMetric+strands)*templesMask;
  diffuseColor.rgb=mix(diffuseColor.rgb,roots*(.85+.15*wisps),rootMask);
  diffuseColor.rgb*=1.-.10*templesMask*smoothstep(-17.,1.,hairMetric);

`
const tangent = `
  // Derivative frame works at both the hand and the face without UV seams.
  vec3 posDx=dFdx(-vViewPosition),posDy=dFdy(-vViewPosition);
  vec2 texDx=dFdx(dermalUv),texDy=dFdy(dermalUv);
  vec3 orthoA=cross(posDy,normal),orthoB=cross(normal,posDx);
  vec3 t=orthoA*texDx.x+orthoB*texDy.x;
  vec3 b=orthoA*texDx.y+orthoB*texDy.y;
  float il=inversesqrt(max(1.e-18,max(dot(t,t),dot(b,b))));
  vec2 grad=(pore.xy-.5)*.63+(grain.xy-.5)*.24;
  // A shallow clavicular furrow in template metres follows the fitted shoulders.
  float collar=abs(vTemplate.x);
  float clav=1000.*(vTemplate.y-1.365-.245*collar+.009*sin(collar*27.));
  float ridge=clav*exp(-.009*clav*clav)*smoothstep(.015,.042,collar)*(1.-smoothstep(.125,.169,collar))*smoothstep(.01,.059,vTemplate.z);
  float shoulder=smoothstep(1.24,1.34,vTemplate.y)*(1.-smoothstep(1.41,1.49,vTemplate.y));
  grad.y+=.012*ridge;
  normal=normalize(normal+fine*(1.85+shoulder*.38)*(t*grad.x+b*grad.y)*il);
`
// Integrate the red channel over a wider angle than blue. This is a
// thickness-dependent wrapped lobe, not screen-space diffusion or a blur.
const skinLighting = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
  'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );',
  `
  float cosine=dot(geometryNormal,directLight.direction);
  vec3 radius = vec3(.47,.255,.135)*(.38+1.12*vDermis.g);
  vec3 wrapped = clamp((cosine+radius)/(1.+radius),0.,1.);
  vec3 scattered = mix(vec3(dotNL),wrapped,fine*.84);
  vec3 through = vec3(.39,.061,.022)*vDermis.g*fine*pow(max(0.,-cosine),2.);
  reflectedLight.directDiffuse += directLight.color*(scattered+through)*diffuseBRDF*(1.0-F);
  `,
)
export function complexion(
  pack: Pack,
  portrait: THREE.Texture,
  fabric: THREE.Texture,
  bindHead: THREE.Matrix4,
) {
  const micro = poreMap()
  const fine = { value: 1 }
  const paint = {
    bindHead: { value: bindHead },
    fine,
    complexion: { value: new THREE.Color() },
    lipstick: { value: new THREE.Color() },
    finishFilm: { value: new THREE.Vector3(0.37, 0.19, 0.76) },
    roots: { value: new THREE.Color() },
    micro: { value: micro },
    referenceFace: { value: portrait },
  }
  const skin = patch(
    new THREE.MeshPhysicalMaterial({ roughness: 0.56, ior: 1.4, specularIntensity: 0.56 }),
    'skin',
    paint,
    (s) =>
      s
        .replace('#include <map_fragment>', skinColor)
        .replace(
          '#include <roughnessmap_fragment>',
          `
   float roughnessFactor=mix(roughness,
     clamp(.493+.28*(pore.b-.46)+.117*(1.-imageMask)-.119*lip-.072*oilZone-.045*cheek,.25,.76),fine);
   roughnessFactor=mix(roughnessFactor,finishFilm.x,lip*fine);`,
        )
        .replace('#include <normal_fragment_maps>', tangent)
        .replace(
          '#include <opaque_fragment>',
          `
          // A second wet lobe follows surface normals, never a screen-space stripe.
          vec3 lipV=normalize(vViewPosition);
          vec3 lipH=normalize(lipV+normalize(vec3(-.38,.48,.94)));
          float lobe=pow(max(0.,dot(normal,lipH)),mix(30.,108.,finishFilm.y));
          float glaze=(.8+.2*grain.b)*lobe+.22*pow(1.-clamp(dot(normal,lipV),0.,1.),3.);
          outgoingLight*=1.-coverage*(.42*fold+.33*(1.-cavity));
          outgoingLight+=vec3(1.,.86,.8)*lip*finishFilm.y*fine*glaze;
          #include <opaque_fragment>
        `,
        )
        .replace('#include <lights_physical_pars_fragment>', skinLighting),
    skinUniforms,
  )
  const cloth = (id: string, color: number, ref: string) =>
    patch(
      new THREE.MeshPhysicalMaterial({
        side: THREE.DoubleSide,
        color,
        roughness: 0.84,
        sheen: 0.32,
        sheenColor: 0x8e8270,
        sheenRoughness: 0.73,
      }),
      id,
      { bindHead: paint.bindHead, wardrobe: { value: fabric } },
      (s) =>
        s.replace(
          '#include <map_fragment>',
          `
  vec3 fiber = clamp(texture2D(wardrobe,vAtlas).rgb / ${ref},.3,1.6);
  float ribs = abs(sin(vRest.x * 2180.+vRest.z*417.+sin(vRest.y*650.)*.14));
  float weave = mix(1.,.902+.15*ribs,1.-smoothstep(.0003,.0019,fwidth(vRest.x)));
  diffuseColor.rgb*=mix(vec3(1.),fiber,vDermis.b*.55)*mix(.54,1.,vDermis.r)*(.4+.8*vDermis.a)*weave;
  `,
        ),
      'uniform sampler2D wardrobe;',
    )
  const knit = cloth('knit', 0xe5d6be, 'vec3(.76,.66,.53)')
  const slacks = cloth('slacks', 0x332f2e, 'vec3(.062,.052,.046)')
  const lit = (color: number, roughness: number, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide })
  const shoulders = skin.clone()
  shoulders.onBeforeCompile = skin.onBeforeCompile
  shoulders.customProgramCacheKey = skin.customProgramCacheKey
  const satin = patch(
    new THREE.MeshPhysicalMaterial({
      color: 0xf0dec2,
      metalness: 0,
      roughness: 0.37,
      sheen: 0.54,
      sheenColor: 0xffecd6,
      sheenRoughness: 0.64,
      specularIntensity: 0.42,
      anisotropy: 0.51,
      anisotropyRotation: Math.PI / 2,
      side: THREE.DoubleSide,
    }),
    'satin',
    { bindHead: paint.bindHead },
    (s) =>
      s
        .replace(
          '#include <map_fragment>',
          `
     float warp=vAtlas.x*6.28318;
     float weft=vAtlas.y;
     float gather=exp(-pow(abs((weft-.6)*4.7),2.));
     float drape=sin(7.*warp+weft*2.)*(1.-smoothstep(.19,.95,weft));
     float bias=sin(28.*weft+2.2*sin(warp*1.8+.23))*gather;
     diffuseColor.rgb*=.955+.045*vDermis.r+.01*bias+.012*drape;
     // Only the live cloth chart uses the high green channel. The original
     // fitted sheet keeps its exact finish. Edge lines are filtered in UV.
     float edging=0.;
     if(vDermis.g>.9){
       float fiber=sin(21.*warp+weft*5.5)*.024+sin(72.*weft+sin(warp)*2.)*.009;
       diffuseColor.rgb*=.79+.24*smoothstep(.02,.8,weft)+fiber;
       float aa=max(fwidth(weft),.00015);
       // One tone-on-tone satin facing. Fade subpixel highlights where
       // the fabric turns away instead of outlining each gathered fold.
       float depth=1.-smoothstep(.005,.016+aa,weft);
       edging=(1.-smoothstep(.0009,.003+aa,abs(weft-.009)))*min(1.,.0018/aa);
       diffuseColor.rgb*=(1.-.15*depth)*(1.+.19*edging);
     }
   `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
      normal=normalize(normal+tbn[1]*bias*.018+tbn[0]*drape*.017);
   `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
      // A broad directional lobe along the warp, tinted by the dye.
      vec3 V=normalize(vViewPosition);
      float alignment=dot(normalize(vec3(-.53,.37,.77)+V),normal);
      float bloom=pow(max(0.,alignment),12.)*(.78+.22*drape);
      float hemLight=pow(max(0.,1.-abs(dot(normal,V))),2.);
      if(vDermis.g>.9) {
        float selvage=1.-smoothstep(.0,.14,weft);
        float pressure=1.-vDermis.b;
        vec3 weave=mix(totalDiffuse,diffuseColor.rgb,.35);
        outgoingLight=mix(outgoingLight,weave,pressure);
        outgoingLight=mix(outgoingLight,diffuseColor.rgb*1.06,.34*selvage);
        outgoingLight+=mix(diffuseColor.rgb,vec3(.81,.66,.43),.25)*.13*edging;
      }
      outgoingLight += (.102*bloom+.055*hemLight)*mix(vec3(1.,.96,.88),diffuseColor.rgb,.62);
      #include <opaque_fragment>
   `,
        ),
  )
  const yarn = { value: new THREE.Vector2(1.42, 0.08) }
  const nylon = patch(
    new THREE.MeshPhysicalMaterial({
      roughness: 0.49,
      sheen: 0.26,
      sheenColor: 0x765858,
      sheenRoughness: 0.39,
      specularIntensity: 0.26,
      side: THREE.DoubleSide,
    }),
    'stocking',
    { bindHead: paint.bindHead, complexion: paint.complexion, yarn },
    (s) =>
      s
        .replace(
          '#include <normal_fragment_maps>',
          `
      // Millimetre chart follows the skinned surface. Finer features only
      // change the lighting normal, never the garment or support geometry.
      vec2 chart=vAtlas*vec2(96.,220.)-vec2(48.,40.);
      float u=chart.x, s=chart.y;
      float detail=vDermis.b*(1.-smoothstep(1.45,4.,length(fwidth(chart))));
      float distal=smoothstep(24.,141.,s);
      float extensor=exp(-.5*pow(abs(u+6.+9.*distal)/3.15,2.))
                     +.76*exp(-.5*pow(abs(u-1.-10.*distal)/2.6,2.))
                     +.43*exp(-.5*pow(abs(u-5.-15.*distal)/2.5,2.));
      // A shallow bifurcation, asymmetric between the two feet. The wider
      // subsurface colour lobe is filtered by skin and the nylon layer.
      float trunk=-16.+.147*(s-28.)+2.45*sin(.087*s+sign(vTemplate.x)*.72);
      float fork=trunk+.47*(s-78.)+1.2*sin(.108*(s-78.));
      float distA=abs(u-trunk),distB=abs(u-fork);
      float fadeA=smoothstep(29.,56.,s)*(1.-smoothstep(104.,131.,s));
      float fadeB=smoothstep(74.,87.,s)*(1.-smoothstep(102.,121.,s));
      float venous=fadeA*exp(-.5*distA*distA/2.65)+.72*fadeB*exp(-.5*distB*distB/1.87);
      float dye=detail*(fadeA*exp(-.5*distA*distA/8.41)+.6*fadeB*exp(-.5*distB*distB/6.25));
      float relief=.00055*extensor+.00034*venous;
      vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
      vec3 a=cross(dy,normal),b=cross(normal,dx);
      float det=dot(dx,a);
      vec3 grad=(a*dFdx(relief)+b*dFdy(relief))*sign(det)/max(1.e-12,abs(det));
      normal=normalize(normal-detail*grad*min(1.,.19/max(1.e-6,length(grad))));
      float cosine=max(.065,abs(dot(normal,normalize(vViewPosition))));
      // Longer optical path towards the limb silhouette. No transparent
      // sorting or bare leg mesh: the hosiery itself carries the skin tint.
      // Artistic optical-depth presets. Denier is not a measured transmission.
      float transmissionYarn=exp(-yarn.x/max(.08,cosine));
      float weave=sin(vRest.y*2740.+sin(vRest.x*290.))*(1.-smoothstep(.0009,.0026,fwidth(vRest.y)));
      diffuseColor.rgb=(vec3(.009,.006,.009)+complexion*(1.-dye*vec3(.151,.054,.018))*transmissionYarn*.69)*(.95+.04*weave);
    `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
        vec3 yarnV=normalize(vViewPosition);
        float shine=pow(max(0.,dot(normal,normalize(yarnV+vec3(.46,.42,.79)))),22.);
        outgoingLight+=yarn.y*(shine*.5+.21*pow(max(0.,1.-cosine),2.))*vec3(.94,.863,.82);
        #include <opaque_fragment>
      `,
        ),
    'uniform vec3 complexion; uniform vec2 yarn;',
  )
  // Let the curved upper reflect the room. The facing and sole are matte.
  const patent = new THREE.MeshPhysicalMaterial({
    color: 0x100f15,
    roughness: 0.32,
    specularIntensity: 0.31,
    clearcoat: 0.54,
    clearcoatRoughness: 0.22,
    side: THREE.DoubleSide,
  })
  const body: Record<string, THREE.Material> = {
    satin,
    shoulders,
    hosiery: nylon,
    patent,
    insole: lit(0x161319, 0.57),
    shoeMetal: lit(0xce9747, 0.21, 0.59),
    skin,
    knit,
    slacks,
    gums: lit(0x783139, 0.46),
    teeth: lit(0xd2c6af, 0.4),
    brass: lit(0xdea94e, 0.29, 0.8),
    leather: lit(0x42271c, 0.4, 0.04),
    jade: lit(0x205141, 0.22, 0.36),
  }
  const colors: Record<string, number> = {
    flax: 0xdfcfb3,
    clay: 0x8a382c,
    juniper: 0x33514c,
    ink: 0x24354c,
  }
  function repaint(look: ActorLook, finish: ReturnType<typeof finishValues>) {
    const film = { gloss: [0.195, 0.83, 0.93], satin: [0.37, 0.19, 0.76], matte: [0.63, 0.02, 0.95] }[
      finish.lipFinish
    ]
    paint.finishFilm.value.fromArray(film)
    yarn.value.set(
      { sheer15: 0.83, sheer20: 1.42, silk40: 2.14, opaque80: 3.85 }[finish.hosiery],
      finish.lustre === 'pearl' ? 0.115 : 0.047,
    )
    const resolved = realize(look)
    paint.complexion.value.set(resolved.skin)
    paint.lipstick.value.set(look.lips ?? finish.tint)
    paint.roots.value.set(resolved.hair)
    knit.color.setHex(colors[resolved.garments.knit] ?? colors.flax)
    const palette: Record<string, number> = {
      flax: 0xe1c39f,
      clay: 0x702535,
      juniper: 0x1e4a43,
      ink: 0x182335,
    }
    satin.color.setHex(palette[resolved.garments.knit] ?? palette.flax)
    const gala = resolved.garments.cut !== 'day'
    for (const name of ['satin', 'patent', 'insole', 'shoeMetal', 'hosiery', 'shoulders'])
      body[name].visible = gala
    for (const name of ['knit', 'slacks', 'leather', 'brass', 'jade']) body[name].visible = !gala
    fine.value = look.garments?.finish === 'plain' ? 0 : 1
    skin.specularIntensity = fine.value ? 0.63 : 0.38
  }
  return {
    repaint,
    fine,
    colors: body,
    materials: (eyes: Record<string, THREE.Material>) =>
      pack.h.ranges.map(([name]) => eyes[name] ?? body[name]),
    dispose: () => {
      portrait.dispose()
      fabric.dispose()
      micro.dispose()
    },
  }
}
