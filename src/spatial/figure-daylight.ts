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
      // Preserve finer threads and pores from the authored atlas at portrait
      // distance. Keep mip filtering in wide views and while the body moves.
      .replace('texture2D(map, vMapUv)', 'texture2D(map, vMapUv, -.45)')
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
      float sky=smoothstep(-.9,.85,dot(worldN,normalize(toward)));
      // The lower part of a window also sees the cloth and the near jaw in
      // profile. Integrate a second direction for a softer aperture edge.
      float side=smoothstep(-.65,1.,dot(worldN,normalize(toward+vec3(0.,-.35*r,.45*r))));
      float bounce=visibility*(.16+1.5*sky+1.15*side);
      float rim=1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
      float transmission=visibility*sky*rim*rim;
      float skin=(1.-fabric)*smoothstep(.12,.37,diffuseColor.r);
      // Less sky on downward-facing folds. Keep warm reflected light
      // below the face and a cooler wrap from the window.
      vec3 tint=mix(vec3(1.015,.953,.90),vec3(.88,1.,1.105),clamp(.29+.55*sky+.24*worldN.y,0.,1.));
      // Thin skin and matte cloth respond differently to a broad sky.
      // Retain weave contrast from the wardrobe map, without another texture.
      float weave=clamp(dot(texLinear,vec3(.21,.72,.07))-.48,-.15,.15);
      vec3 albedo=mix(vec3(1.1,1.015,.972),vec3(.78+.75*weave),fabric);
      reflectedLight.indirectDiffuse*=albedo*tint*(.31+bounce);
      // Soft, warm transmission in skin. Matte yarn has a much cooler
      // grazing sheen. Neither term can brighten clothing away from a window.
      reflectedLight.indirectDiffuse+=transmission*(
        skin*vec3(.14,.054,.028)+fabric*diffuseColor.rgb*vec3(.24,.27,.31));
      reflectedLight.directDiffuse*=mix(.59,.94,sky)*mix(1.,.9,fabric);
      reflectedLight.indirectSpecular*=mix(.24,.09,fabric);
      reflectedLight.directSpecular*=mix(.46,.15,fabric);
    `,
      )
}
