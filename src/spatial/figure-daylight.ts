import type * as THREE from 'three'

/** A broad aperture seen from the skin and cloth. Keep the actor in the
 * existing batch. Animated vertices, normals and the shadow test stay live. */
export type FigureDaylight = {
  center: THREE.Vector3
  radius: number
}
export function figureDaylight(
  shader: THREE.WebGLProgramParametersWithUniforms,
  window: FigureDaylight,
  faceWidth: number,
) {
  shader.uniforms.aperture = { value: window.center }
  shader.uniforms.windowRadius = { value: window.radius }
  shader.uniforms.faceEnd = { value: faceWidth }
  shader.fragmentShader =
    'uniform vec3 aperture; uniform float windowRadius, faceEnd;\n' +
    shader.fragmentShader
      .replace(
        '#include <roughnessmap_fragment>',
        `
      #include <roughnessmap_fragment>
      float fabric=step(faceEnd,vMapUv.x)*smoothstep(.1,.65,vFigureBlend);
      roughnessFactor=mix(.74,.97,fabric);
    `,
      )
      .replace(
        '#include <aomap_fragment>',
        `
      #include <aomap_fragment>
      vec3 toward=aperture-cameraPosition+vViewPosition*mat3(viewMatrix);
      vec3 worldN=normal*mat3(viewMatrix);
      float r=windowRadius;
      float visibility=r*r/(r*r+dot(toward,toward));
      float sky=smoothstep(-.56,.94,dot(worldN,normalize(toward)));
      float bounce=visibility*(.32+1.18*sky);
      // Less sky on downward-facing folds. Keep warm reflected light
      // below the face and a cooler wrap from the window.
      vec3 tint=mix(vec3(1.035,.936,.845),vec3(.93,1.,1.065),clamp(.29+.55*sky+.24*worldN.y,0.,1.));
      // Thin skin and matte cloth respond differently to a broad sky.
      // Retain weave contrast from the wardrobe map, without another texture.
      float weave=clamp(dot(texLinear,vec3(.21,.72,.07))-.48,-.15,.15);
      vec3 albedo=mix(vec3(1.04,.995,.97),vec3(1.+.28*weave),fabric);
      reflectedLight.indirectDiffuse*=albedo*tint*(.38+bounce);
      reflectedLight.directDiffuse*=mix(.70,.98,sky);
      reflectedLight.indirectSpecular*=mix(.24,.09,fabric);
      reflectedLight.directSpecular*=mix(.46,.15,fabric);
    `,
      )
}
