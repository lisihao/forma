import {
  BackSide,
  Color,
  Material,
  Mesh,
  ShaderMaterial,
  SkinnedMesh,
  Texture,
  UniformsLib,
  UniformsUtils,
} from 'three'
import { LAMPS, type PilotLight } from './light'
import { FACE, type Face, type Features } from './face'
import { BEND } from './paint/hair'

/**
 * How she is painted: flat colour, one tone of shade with a clear edge, and a dark outline, as in the drawings.
 *
 * Her model carries it in its vertex colours. RGB is the paint, in linear light. Alpha is `tone(kind, open)`: what the thing is made of, and how open to the
 * light it lies. Finer drawing (seams, prints, highlights) comes from the part's own file in `paint/`.
 */
export const SKIN = 0
/** Woven cloth: the coat, the top, the trousers. */
export const CLOTH = 1
/** Anything hard or shiny: leather, webbing, buckles, rubber soles, the pistol. */
export const GEAR = 2
export const HAIR = 3
/** `open`: 0 always in shade, 0.5 as the light falls, 1 always lit. */
export function tone(kind: number, open = 0.5): number {
  return (kind + Math.max(0.05, Math.min(0.95, open))) / 4
}

type Light = {
  /** Light the whole of her gives off, such as from a shield. */
  uAura: { value: Color }
  uKey: PilotLight['uKey']
  uStudio: PilotLight['uStudio']
  uKeyTint: PilotLight['uKeyTint']
  uAir: PilotLight['uAir']
  uDusk: PilotLight['uDusk']
}
export type Paint = Light & {
  uMap: { value: Texture }
  uSide: Features['uSide']
  uAhead: Features['uAhead']
}
export type FacePaint = Light & Features

function lit(light: PilotLight): Light {
  return {
    uAura: light.uAura,
    uKey: light.uKey,
    uStudio: light.uStudio,
    uKeyTint: light.uKeyTint,
    uAir: light.uAir,
    uDusk: light.uDusk,
  }
}

/** `bend` is GLSL that may still move `at`. */
const vertex = (head: string, bend: string): string => `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_vertex>
#include <skinning_pars_vertex>
${LAMPS}
varying vec4 vPaint;
varying vec2 vArt;
varying vec3 vN;
varying vec3 vWorld;
varying vec3 vLamp;
${head}
void main() {
    vPaint = color; vArt = uv;
    vec3 transformed = position;
    vec3 objectNormal = normal;
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <skinning_vertex>
    vec4 at = modelMatrix * vec4(transformed, 1.0);
    ${bend}
    vWorld = at.xyz;
    vec3 transformedNormal = normalize(normalMatrix * objectNormal);
    vN = normalize((vec4(transformedNormal, 0.0) * viewMatrix).xyz);
    vec4 mvPosition = viewMatrix * at;
    vLamp = lamplight(mvPosition.xyz, transformedNormal);
    gl_Position = projectionMatrix * mvPosition;
    vec4 worldPosition = at;
    #include <shadowmap_vertex>
}`

/**
 * A part's own drawing. `paint` is GLSL with two functions, both in linear light:
 *   vec3 decorate(vec3 base, float kind, out float drawn)   lays seams and prints over the vertex colours before they are lit; `drawn` is how much of the spot is print
 *   vec3 finish(vec3 c, vec3 base, float kind, float lit, vec3 n, vec3 v)   adds highlights afterwards
 * They may read `vArt` (the uv; u below -0.5 means a plain spot), `vWorld`, `uMap` (the part's sheet) and set `gBright` (how far a spot may shine past white).
 */
export function toon(
  paint: string,
  sheet: Texture,
  face: Face,
  light: PilotLight,
  bend = '',
): ShaderMaterial {
  return new ShaderMaterial({
    toneMapped: false,
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.lights),
      ...lit(light),
      uMap: { value: sheet },
      uSide: face.uniforms.uSide,
      uAhead: face.uniforms.uAhead,
      uHair: { value: new Color().setRGB(0.0385, 0.049, 0.118) },
      uHighlight: { value: new Color().setRGB(0.05, 0.123, 0.47) },
      uCoat: { value: new Color(1, 1, 1) },
    },
    lights: true,
    vertexColors: true,
    vertexShader: vertex('uniform float uSide;\nuniform vec3 uAhead;', bend),
    fragmentShader: fragment('uniform sampler2D uMap;\n' + paint),
  })
}

/**
 * From the front her face is drawn almost flat, so that the far eye keeps its width when she turns. A real face as flat as that would hide the eye in profile,
 * so as she is seen from the side the cheek toward the viewer is pressed back to where the side drawing has it. `cheek` says by how many millimetres, for a
 * point in the world and its place on her face in millimetres.
 */
const CHEEK = `
uniform float uSide;
uniform vec3 uAhead;
uniform vec3 uMiddle;
float cheek(vec3 at, vec2 spot) {
    if (uSide == 0.0 || spot.y < 1424.0 || spot.y > 1590.0 || abs(spot.x) > 90.0) { return 0.0; }
    // Only the near cheek at first. Close to true profile the far one goes with it, or a strip of it would show past her nose.
    float x = spot.x * sign(uSide), part = abs(uSide) * (x < 0.0 ? smoothstep(0.86, 1.0, abs(uSide)) : 1.0);
    x = abs(x);
    // How far forward the side drawing has the eye, and lower down the corner of the mouth.
    float o = x - 19.4, m = x - 14.0, eye = 70.8 - (o < 0.0 ? 1.6 * o : 0.356 * o + 0.0089 * o * o), mouth = 68.7 - (m < 0.0 ? 0.98 * m : 0.45 * m + 0.0080 * m * m) + 2.0 * max(0.0, 6.0 - x);
    // Above the brows her forehead comes forward again.
    float most = mix(mouth, eye, smoothstep(1438.0, 1462.0, spot.y)) + 1.1 * max(0.0, spot.y - 1516.0), ahead = dot(at - uMiddle, uAhead) / dot(uAhead, uAhead) - 6.0;
    return part * max(0.0, ahead - most) * smoothstep(1424.0, 1431.0, spot.y);
}
/** Her far ear draws in to her head: from below its lobe would show under her jaw like a bump on it. */
float tuck(vec3 at, vec2 spot) {
    return spot.x > 200.0 && spot.y > 1400.0 ? 0.35 * smoothstep(-0.70, -0.80, dot(normalize(at - uMiddle), normalize(cameraPosition - uMiddle))) : 0.0;
}`

/** Paint for her face, whose features the shader draws. */
export function toonFace(face: Face, light: PilotLight): ShaderMaterial {
  return new ShaderMaterial({
    toneMapped: false,
    uniforms: { ...UniformsUtils.clone(UniformsLib.lights), ...lit(light), ...face.uniforms },
    lights: true,
    vertexColors: true,
    vertexShader: vertex(
      CHEEK,
      'at.xyz -= uAhead * cheek(at.xyz, uv); at.xyz = mix(at.xyz, uMiddle, tuck(at.xyz, uv));',
    ),
    fragmentShader: fragment(
      FACE +
        `
float gDrawn;
vec3 decorate(vec3 base, float kind, out float drawn) { vec3 c = drawFace(base, vArt, drawn); gDrawn = drawn; return c; }
vec3 finish(vec3 c, vec3 base, float kind, float lit, vec3 n, vec3 v) {
    // The shade under her jaw and beside her fringe, as models/head.ts painted it into the tone, with a clear edge. Eyes and brows stay clear of it.
    float under = (0.80 - 4.0 * vPaint.a) / 0.03;
    // Flat colour: neither being lit a little less nor the rim of light may draw a faint edge across her cheek.
    c = c * (1.0 + (1.0 - lit) * vec3(0.14, 0.31, 0.34)) - base * (0.02 + 0.06 * lit) * smoothstep(0.60, 0.80, 1.0 - max(0.0, dot(n, v)));
    return c * mix(vec3(1.0), vec3(0.80, 0.65, 0.65), (1.0 - gDrawn) * clamp((under - 0.5) / max(fwidth(under), 1.0e-4) + 0.5, 0.0, 1.0));
}`,
    ),
  })
}

function fragment(paint: string): string {
  return `
#include <common>
#include <lights_pars_begin>
#include <packing>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
uniform vec3 uAura;
uniform vec3 uKey;
uniform float uStudio;
uniform vec3 uKeyTint;
uniform vec3 uAir;
uniform vec3 uDusk;
varying vec4 vPaint;
varying vec2 vArt;
varying vec3 vN;
varying vec3 vWorld;
varying vec3 vLamp;
/** How far a spot may shine past the limit below: the whites of her eyes a little, the lights in them a lot. */
float gBright;
${paint}
void main() {
    float code = clamp(vPaint.a, 0.0, 0.999) * 4.0, kind = floor(code), open = code - kind;
    float skin = step(kind, 0.5), gear = step(1.5, kind) * step(kind, 2.5), hair = step(2.5, kind), cloth = 1.0 - skin - gear - hair;
    float drawn;
    gBright = 0.0;
    vec3 paint = decorate(vPaint.rgb, kind, drawn), n = normalize(vN), v = normalize(cameraPosition - vWorld);
    // One tone of shade. The world's shadows join it instead of darkening it twice.
    float turned = dot(n, uKey) * 0.5 + 0.5 + (open - 0.5) * mix(0.9, 0.45, cloth);
    // Where things lie close together the model is painted less open (\`models/shade.ts\`): that shade stays, whichever way the light falls.
    float deep = smoothstep(0.50, 0.08, open);
    float lit = smoothstep(mix(0.47, 0.495, cloth), mix(0.57, 0.525, cloth), turned) * mix(1.0, smoothstep(0.15, 0.85, getShadowMask()), mix(0.75, 0.90, cloth));
    lit *= 1.0 - 0.75 * deep * cloth;
    // White cloth is shaded in lavender, black things in deep blue.
    float dark = smoothstep(0.30, 0.10, dot(paint, vec3(0.2126, 0.7152, 0.0722)));
    // Her face, painted with the most open tone, is lit from wherever it is seen.
    lit = mix(lit, max(lit, 0.92), skin * step(0.76, open));
    vec3 shade = skin * vec3(0.93, 0.76, 0.73) + cloth * mix(vec3(0.640, 0.620, 0.780), vec3(0.50, 0.50, 0.62), dark) + gear * vec3(0.52, 0.52, 0.64) + hair * vec3(0.60, 0.60, 0.74);
    // Painted eyes and lips stay clear when her face turns from the light.
    shade = mix(shade, vec3(0.97, 0.93, 0.94), skin * drawn * 0.8);
    // Shaded cloth is lighter where it faces the viewer and darker round the sides, so that it never goes flat.
    shade *= mix(1.0, mix(0.90, 1.12, smoothstep(0.45, 0.90, dot(n, v))), cloth);
    shade *= 0.92 + 0.12 * n.y;
    vec3 c = paint * mix(shade, uKeyTint, lit) * mix(vec3(1.0), mix(vec3(1.14, 1.17, 1.19), vec3(1.24, 1.22, 1.24), step(0.76, open)), skin * (1.0 - 0.7 * drawn));
    // Shade between things that touch: warm and faint on skin.
    c *= mix(vec3(1.0), cloth * vec3(0.66, 0.64, 0.74) + skin * vec3(0.90, 0.80, 0.77) + gear * vec3(0.66, 0.66, 0.72) + hair * vec3(0.80, 0.80, 0.86), deep);
    float facing = max(0.0, dot(n, v)), edge = smoothstep(0.60, 0.80, 1.0 - facing);
    // A thin rim of light keeps black things clear of a dark room.
    c += (paint * (0.10 + 0.30 * lit) + vec3(0.020, 0.024, 0.036) * dark) * edge * (1.0 - 0.80 * skin);
    // Hard things catch a crisp band of light.
    float shine = dot(n, normalize(v + uKey));
    c += gear * (paint * 0.9 + 0.035) * smoothstep(0.90, 0.95, shine) * (0.35 + 0.65 * lit);
    c = finish(c, paint, kind, lit, n, v);
    // The room's own light. Her skin takes on less of it and stays warm.
    vec3 air = mix(uDusk, uAir, lit);
    c *= mix(air, mix(vec3(1.0), vec3(1.05, 1.0, 0.95) * dot(air, vec3(0.333)), 0.6), skin);
    // Paint stays below the brightness where things start to glow (a bloom pass from 0.92 up).
    float most = mix(0.87, 0.88, skin);
    c *= most / max(most, dot(c, vec3(0.2126, 0.7152, 0.0722)));
    // Coloured light tints white cloth; it never pushes it past white, where it would start to glow.
    float ceiling_ = max(0.93, max(c.r, max(c.g, c.b)));
    c += paint * vLamp * (0.22 + 0.75 * edge) + uAura * (0.30 + 0.70 * edge) * mix(vec3(1.0), paint, 0.5);
    // In the studio the kicker reflects off the hair and shoulders independently
    // of their dark pigment. Preserve the face drawing and vary it with the lamp.
    float grazing = pow(1.0 - clamp(facing, 0.0, 1.0), 2.4);
    c += uStudio * vLamp * grazing * (0.94 * hair + 0.55 * cloth + 0.16 * (1.0 - drawn) * skin);
    c *= min(1.0, ceiling_ / max(0.001, max(c.r, max(c.g, c.b))));
    // No light may push her skin over that brightness.
    c *= mix(1.0, 0.89 / max(0.89, dot(c, vec3(0.2126, 0.7152, 0.0722))), skin);
    c *= 1.0 + gBright;
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`
}

/** The outline: the model's back, swollen a little and painted nearly black, warmer round skin. */
const inkOf = (faceValue: number, face: Face, light: PilotLight, bend = '') =>
  new ShaderMaterial({
    toneMapped: false,
    uniforms: {
      uPixel: light.uPixel,
      uTurned: face.uniforms.uTurned,
      uSide: face.uniforms.uSide,
      uAhead: face.uniforms.uAhead,
      uMiddle: face.uniforms.uMiddle,
      uFace: { value: faceValue },
    },
    side: BackSide,
    vertexColors: true,
    vertexShader: `
#include <skinning_pars_vertex>
${CHEEK}
uniform float uPixel;
uniform float uTurned;
uniform float uFace;
varying vec4 vPaint;
varying float vShown;
void main() {
    vPaint = color;
    vec3 transformed = position;
    vec3 objectNormal = normal;
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <skinning_vertex>
    vec4 at = modelMatrix * vec4(transformed, 1.0);
    ${bend}
    vec3 n = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);
    float far = distance(cameraPosition, at.xyz);
    vShown = 1.0;
    if (uFace > 0.5) {
        // Nose and lips, known by their place on her face in millimetres, have a line only when she is seen from the side: from the front one that comes and
        // goes there reads as dirt. The tip of her nose gets it first, bridge and lips when she is nearly in profile.
        float nose = smoothstep(1420.0, 1425.0, uv.y) * smoothstep(1487.0, 1480.0, uv.y) * smoothstep(20.0, 15.0, abs(uv.x)), tip = smoothstep(17.0, 7.0, abs(uv.y - 1460.0));
        vShown = mix(1.0, smoothstep(mix(0.80, 0.22, tip), mix(1.0, 0.42, tip), uTurned), nose);
        // The middle of the cheek toward the viewer needs none. It is pressed back, and from afar, where the outline is thick, that would come through as a
        // line under her eye. From well to the side the hollow beside her nose is part of it. The edge of her jaw keeps its line.
        float x = uv.x * sign(uSide), above = smoothstep(1410.0, 1413.0, uv.y - 0.6 * x), aside = abs(uSide);
        float hollow = smoothstep(6.0, 8.0, x) * smoothstep(1478.0, 1475.0, uv.y) * smoothstep(0.88, 0.97, aside), middle = smoothstep(13.0, 16.0, x) * smoothstep(1524.0, 1518.0, uv.y) * smoothstep(0.02, 0.15, aside);
        vShown *= 1.0 - smoothstep(66.0, 60.0, x) * above * max(hollow, middle);
        // Where her ear grows out of her head it has none, in front and behind.
        if (uv.x > 200.0 && uv.y > 1400.0) { float across = uv.x - 300.0; vShown *= across > -22.0 ? smoothstep(9.0, 4.0, across) : smoothstep(-53.0, -48.0, across); }
        // The outline goes back with her cheeks, or it would stand out past them.
        at.xyz -= uAhead * cheek(at.xyz, uv);
        at.xyz = mix(at.xyz, uMiddle, tuck(at.xyz, uv));
    }
    at.xyz += n * clamp(far * uPixel * 1.6, 0.0004, 0.006) * vShown;
    gl_Position = projectionMatrix * viewMatrix * at;
}`,
    fragmentShader: `
varying vec4 vPaint;
varying float vShown;
void main() {
    // The crease by her ear has none (skin open 0.845 to 0.90).
    if (vShown < 0.30 || (vPaint.a > 0.845 / 4.0 && vPaint.a < 0.90 / 4.0)) { discard; }
    float skin = step(vPaint.a, 0.2499);
    vec3 c = mix(vPaint.rgb * 0.06 + vec3(0.0040, 0.0045, 0.0085), vPaint.rgb * vec3(0.16, 0.07, 0.06) + vec3(0.030, 0.012, 0.012), skin);
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`,
  })

/** Give a painted mesh its outline. */
export function outline(mesh: Mesh, face: Face, light: PilotLight): Mesh {
  const drawnIn = inkOf(mesh.name === 'Face' ? 1 : 0, face, light, mesh.name === 'Hair' ? BEND : '')
  let line: Mesh
  if (mesh instanceof SkinnedMesh) {
    const skinned = new SkinnedMesh(mesh.geometry, drawnIn),
      bones = mesh.skeleton
    if (bones === undefined) {
      throw new Error('a skinned mesh without a skeleton: ' + mesh.name)
    }
    skinned.bind(bones, mesh.bindMatrix)
    skinned.bindMode = mesh.bindMode
    skinned.bindMatrixInverse.copy(mesh.bindMatrixInverse)
    line = skinned
  } else {
    line = new Mesh(mesh.geometry, drawnIn)
  }
  line.name = mesh.name + ' outline'
  line.position.copy(mesh.position)
  line.quaternion.copy(mesh.quaternion)
  line.scale.copy(mesh.scale)
  line.castShadow = false
  line.receiveShadow = false
  line.frustumCulled = false
  const parent = mesh.parent
  if (parent !== undefined && parent !== null) {
    parent.add(line)
  }
  return line
}

/** Paint and outline one mesh of hers. */
export function dress(mesh: Mesh, paint: Material, face: Face, light: PilotLight): Mesh {
  mesh.material = paint
  mesh.castShadow = true
  mesh.receiveShadow = true
  return outline(mesh, face, light)
}
