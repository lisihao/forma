import { Color, Vector3 } from 'three'

/** Studio default adapted from anime-pilot/src/world/light.ts. Colours are linear. */
export const KEY = new Vector3(0.34, 0.86, 0.46).normalize()

export function createLight() {
  return {
    uKey: { value: KEY.clone() },
    uStudio: { value: 0 },
    uAura: { value: new Color(0, 0, 0) },
    uKeyTint: { value: new Color().setRGB(1.0, 0.985, 0.97) },
    /** ActorLighting supplies separate tints for lit and shaded areas. */
    uAir: { value: new Color(1, 1, 1) },
    uDusk: { value: new Color(1, 1, 1) },
    /** Metres that one unit of outline covers at one metre from the lens. */
    uPixel: { value: 0.001 },
  }
}
export type PilotLight = ReturnType<typeof createLight>

/** Needs `lights: true`, <common> and <lights_pars_begin>. The scene's point lights on a surface; both arguments are in view space. */
export const LAMPS = `
vec3 lamplight(vec3 at, vec3 n) {
    vec3 sum = vec3(0.0);
    #if NUM_POINT_LIGHTS > 0
    for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
        vec3 l = pointLights[i].position - at; float d = max(0.25, length(l)), far = max(0.01, pointLights[i].distance);
        float cut = pointLights[i].distance > 0.0 ? clamp(1.0 - pow(d / far, 4.0), 0.0, 1.0) : 1.0;
        sum += pointLights[i].color * pow(d, -pointLights[i].decay) * cut * cut * (0.4 + 0.6 * max(0.0, dot(n, l / d)));
    }
    #endif
    sum *= 0.13;
    return sum / (1.0 + 0.9 * max(sum.r, max(sum.g, sum.b)));
}
`
