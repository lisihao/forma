import * as THREE from 'three'

export type CourtFinish = { surfaces: ImageBitmap; lighting?: ImageBitmap }
export function finishCourt(
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>,
  finish: CourtFinish,
  modern: boolean,
) {
  const sun = { value: 0 }
  const material = mesh.material
  const pos = mesh.geometry.getAttribute('position')
  const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2)
  mesh.geometry.setAttribute('uv', uv)
  for (let i = 0; i < pos.count; i++) {
    const kind = mesh.geometry.getAttribute('finish').getX(i)
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i)
    if (kind === 5) uv.setXY(i, 0.87 - (x + 4.87) * 0.041, 0.083 + 0.268 * y)
    else if (kind === 4) uv.setXY(i, Math.atan2(x - 3.2, -z - 0.2) / 2.72 + 0.5, (y + 0.29) / 9.39)
    else if (kind === 3) uv.setXY(i, x * 0.58, z * 0.62)
    else if (kind === 2) uv.setXY(i, x * 0.32, z * 0.36)
    else uv.setXY(i, (x + z * 0.3) * 0.41, (y + 0.28) * 0.58)
  }
  const map = new THREE.Texture(finish.surfaces)
  map.flipY = false
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  map.needsUpdate = true
  material.map = map
  const baked = finish.lighting ? new THREE.Texture(finish.lighting) : undefined
  if (baked) {
    baked.flipY = false
    baked.needsUpdate = true
  }
  applyCourtyardLight(material, baked, sun, modern)
  return { sun, baked }
}
/** Use one outdoor material. The static atlas stores skylight, sunlight and
 * contact in RGB. The tree line behind the three-dimensional houses samples
 * the curved horizon of the panorama, not any of the building surfaces. */
function applyCourtyardLight(
  material: THREE.MeshStandardMaterial,
  baked: THREE.Texture | undefined,
  sun: { value: number },
  modern: boolean,
) {
  material.customProgramCacheKey = () => (baked ? 'court-lit-' : 'court-day-') + modern
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSun = sun
    if (baked) {
      shader.uniforms.uIrradiance = { value: baked }
      const image = baked.image as ImageBitmap
      shader.uniforms.uRows = { value: image.width / image.height }
    }
    shader.vertexShader =
      `
      attribute float finish;
      attribute vec2 uv1;
      varying vec3 vSurface;
    ` +
      shader.vertexShader.replace(
        '#include <uv_vertex>',
        `
      #include <uv_vertex>
      vSurface=vec3(uv1,finish);
    `,
      )
    shader.fragmentShader =
      `
      uniform float uSun;
      ${baked ? 'uniform sampler2D uIrradiance; uniform float uRows;' : ''}
      varying vec3 vSurface;
    ` +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
      vec3 horizon=vec3(0.);
      float kind=vSurface.z;
      if(kind>3.5){
        vec2 uv=vec2(vMapUv.x, .886-.376*vMapUv.y);
        vec3 canopy=texture2D(map,uv).rgb;
        float value=dot(canopy,vec3(.24,.62,.14));
        horizon=mix(vec3(value),canopy,.58)*mix(vec3(.78,.98,1.2),vec3(2.64,2.33,1.89),uSun);
        if(kind>4.5)horizon=vec3(.024,.034,.047)+horizon*mix(.16,.068,vMapUv.y);
      }else if(kind>.5){
        // Wrap inside a tile. Explicit derivatives keep seams from using
        // mip levels containing a neighbouring scan in the atlas.
        vec2 span=vec2(.33,.495);
        vec2 uv=vec2((kind-1.)/3.+.00165,.0025)+fract(vMapUv)*span;
        vec3 sampleColor=textureGrad(map,uv,dFdx(vMapUv)*span,dFdy(vMapUv)*span).rgb;
        if(kind<1.5)diffuseColor.rgb*=mix(vec3(1.),sampleColor*1.72,${modern ? '.13' : '.55'});
        else if(kind<2.5)diffuseColor.rgb*=mix(vec3(1.),sampleColor*6.5,.72);
        else diffuseColor.rgb*=mix(vec3(1.),sampleColor*4.1,${modern ? '.29' : '.71'});
      }
    `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
      if(kind>3.5)outgoingLight=horizon;
      ${
        baked
          ? `else if(vSurface.x>0.) {
        vec3 mapData=texture2D(uIrradiance,vec2(vSurface.x,vSurface.y*uRows)).rgb;
        vec3 sky=mix(vec3(1.47,1.85,2.06),vec3(2.79,2.85,2.73),uSun);
        vec3 skyLight=sky*mapData.r;
        vec3 sunny=vec3(4.55,3.85,2.69)*mapData.g;
        outgoingLight=diffuseColor.rgb*(skyLight+sunny*uSun)*mix(.35,1.,mapData.b);
        if(kind>2.5&&uSun<.995){
          // Broad, broken reflections in wet stone. The small reflected
          // piece of the sky atlas changes with the real view direction.
          vec3 eye=normalize(vViewPosition);
          vec2 hit=vec2(.5-atan(eye.x,eye.z)/2.72,.89-eye.y*.54);
          vec3 canopy=texture2D(map,clamp(hit,vec2(.01,.54),vec2(.99))).rgb;
          float wet=(1.-uSun)*(.08+.12*pow(1.-abs(eye.y),4.));
          outgoingLight=mix(outgoingLight,canopy*vec3(.49,.57,.71)*mapData.r,wet*mapData.b);
        }
      }`
          : ''
      }
      outgoingLight *= mix(1.38,1.23,uSun);
      #include <opaque_fragment>
    `,
        )
  }
}
