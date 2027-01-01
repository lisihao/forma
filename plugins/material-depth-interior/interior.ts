// Janek Mann, MIT. Exact GLSL from interior.glsl at b270ce153344ed0bb23a1766339bc2742d926dbd.
export const interiorShader = String.raw`// Depth-reprojected interior mapping. GLSL ES 3.00, no dependencies. MIT licence.
//
//   vec4 hit = interior(uv, dir, lod);   // rgb = linear colour, a = depth in metres
//
//   uv    where the eye ray crosses the window. (0,0) top left, (1,1) bottom right
//   dir   direction of that ray in window space: x right, y up, z into the room
//   lod   colour mip level, e.g. log2 of the photo texels covered by one screen pixel
//
// The room was photographed 5 x 5 times, always through the same window. Every photo
// has a depth map. "Depth" and "z" always mean metres from the glass, measured
// straight into the room, never the length of a ray.

precision highp float;
precision highp int;
precision highp sampler2DArray;
precision highp sampler3D;

uniform sampler2DArray roomColour;  // 25 photos, sRGB, trilinear, clamp to edge
uniform sampler2DArray roomDepth;   // 25 depth maps, 16 bits split over R (high) and G (low)
uniform sampler3D roomGuide;        // distance to the nearest surface, trilinear, clamp to edge
uniform vec3 roomSize;              // window width, window height, room depth, in metres
uniform float roomRange;            // depth stored as 1.0 in roomDepth and at the end of roomGuide

// Where the photos were taken from, in window widths and heights. The cameras stand one
// room depth outside. A camera with offset k has its eye at uv = 0.5 - k.
// These must match OFFSETS_X and OFFSETS_Y in bake.py.
const float OFFSETS_X[5] = float[5](-1.5, -0.5, 0.0, 0.5, 1.5);
const float OFFSETS_Y[5] = float[5](-2.5, -0.5, 0.0, 0.5, 2.5);

// Distances in metres. They suit rooms a few metres deep.
const int   MAX_STEPS    = 34;
const float MIN_STEP     = 0.022;
const float NEAR_SURFACE = 0.05;   // closer than this, ask the depth maps instead of the guide
const float DEPTH_MATCH  = 0.04;   // photos whose depth is off by this much count half

// Search cost of the last call: guide reads, four-photo depth tests. For debugging.
ivec2 interiorCost;

float max4(vec4 v) { return max(max(v.x, v.y), max(v.z, v.w)); }
float min4(vec4 v) { return min(min(v.x, v.y), min(v.z, v.w)); }

// ---------------------------------------------------------------- 1. choose four photos

struct Cell {
    ivec4 layer;     // the four photos around this ray
    vec4 kx, ky;     // their camera offsets
    vec4 weight;     // bilinear, from the ray's position between the cameras
    vec4 support;    // 1, fading to 0 just before a photo is swapped for another one
};

int interval(float a, float k[5]) {
    return a < k[1] ? 0 : a < k[2] ? 1 : a < k[3] ? 2 : 3;
}

Cell chooseCell(vec2 a) {
    int i = interval(a.x, OFFSETS_X), j = interval(a.y, OFFSETS_Y);
    vec2 lo = vec2(OFFSETS_X[i], OFFSETS_Y[j]);
    vec2 hi = vec2(OFFSETS_X[i + 1], OFFSETS_Y[j + 1]);
    vec2 f = clamp((a - lo) / (hi - lo), 0.0, 1.0);
    // Without this fade, whole objects pop as the camera crosses from one cell to the next.
    // The outer edges of the grid have no next cell, so nothing fades there.
    vec2 l = smoothstep(0.0, 0.05, 1.0 - f), r = smoothstep(0.0, 0.05, f);
    if (i == 3) l.x = 1.0;
    if (j == 3) l.y = 1.0;
    if (i == 0) r.x = 1.0;
    if (j == 0) r.y = 1.0;
    return Cell(ivec4(0, 1, 5, 6) + j * 5 + i,
                vec4(lo.x, hi.x, lo.x, hi.x), vec4(lo.y, lo.y, hi.y, hi.y),
                vec4(1.0 - f.x, f.x, 1.0 - f.x, f.x) * vec4(1.0 - f.y, 1.0 - f.y, f.y, f.y),
                vec4(l.x, r.x, l.x, r.x) * vec4(l.y, l.y, r.y, r.y));
}

// ---------------------------------------------------------------- 2. look a 3D point up in a photo

// p.xy is in window units (uv), p.z in metres. The line from the camera to p crosses
// the glass here. At p.z = 0 every photo gives the same answer, uv itself.
vec2 project(vec3 p, vec2 k) {
    float t = p.z / roomSize.z;
    return 0.5 + (p.xy - 0.5 - k * t) / (1.0 + t);
}

// Nearest sample, never filtered: the average of a lamp and the wall behind it is a
// surface that does not exist. Outside the photo the answer is 0, "sees nothing".
float depthTexel(ivec2 pixel, int layer) {
    ivec2 size = textureSize(roomDepth, 0).xy;
    if (any(lessThan(pixel, ivec2(0))) || any(greaterThanEqual(pixel, size))) return 0.0;
    vec2 bytes = texelFetch(roomDepth, ivec3(pixel, layer), 0).rg * 255.0;
    return (bytes.r * 256.0 + bytes.g) / 65535.0 * roomRange;
}

float depthAt(vec2 uv, int layer) {
    return depthTexel(ivec2(floor(uv * vec2(textureSize(roomDepth, 0).xy))), layer);
}

vec4 depths(Cell c, vec3 p) {
    return vec4(depthAt(project(p, vec2(c.kx.x, c.ky.x)), c.layer.x),
                depthAt(project(p, vec2(c.kx.y, c.ky.y)), c.layer.y),
                depthAt(project(p, vec2(c.kx.z, c.ky.z)), c.layer.z),
                depthAt(project(p, vec2(c.kx.w, c.ky.w)), c.layer.w));
}

// ---------------------------------------------------------------- 3. find the first surface

// If any photo sees past a point, that point is empty. So the gap to the furthest of the
// four depths is positive in free space and drops to zero at the first surface.
float gapAt(Cell c, vec3 p) { return max4(c.support * depths(c, p)) - p.z; }

float guideAt(vec3 p) {
    float code = texture(roomGuide, vec3(p.xy, p.z / roomRange)).r * 255.0;
    return (code - 48.0) * 0.005;
}

float firstSurface(Cell c, vec3 origin, vec3 ray, float end, float axial) {
    float lo = 0.0, hi = end, before = 1.0, after = 0.0, z = 0.0;
    for (int i = 0; i < MAX_STEPS; ++i) {
        vec3 p = origin + ray * z;
        float room = guideAt(p);
        interiorCost.x++;
        if (room < NEAR_SURFACE) {
            float gap = gapAt(c, p);
            interiorCost.y++;
            if (gap <= 0.0) { hi = z; after = gap; break; }
            before = gap;
        } else {
            before = room * axial;
        }
        lo = z;
        z += max(MIN_STEP, 0.99 * room) * axial;
        if (z >= end) break;
    }
    // The surface is between lo and hi. One secant step, kept away from the ends, then a
    // last interpolation. Three bisections look the same and cost twelve depth reads, not four.
    float mid = mix(lo, hi, clamp(before / max(before - after, 1e-5), 0.1, 0.9));
    float gap = gapAt(c, origin + ray * mid);
    interiorCost.y++;
    if (gap > 0.0) { lo = mid; before = gap; } else { hi = mid; after = gap; }
    return mix(lo, hi, clamp(before / max(before - after, 1e-5), 0.04, 0.96));
}

// ---------------------------------------------------------------- 4. blend the photos that see it

// Near a silhouette the bilinear colour sample mixes in the object in front, even when the
// nearest depth matches. Trust the photo less unless all four texels agree on the depth.
float coverage(vec2 uv, int layer, float z) {
    ivec2 p = ivec2(floor(uv * vec2(textureSize(roomDepth, 0).xy) - 0.5));
    vec4 d = vec4(depthTexel(p, layer),               depthTexel(p + ivec2(1, 0), layer),
                  depthTexel(p + ivec2(0, 1), layer), depthTexel(p + ivec2(1, 1), layer));
    return mix(1.0, 0.06, smoothstep(0.09, 0.225, max4(abs(d - z))));
}

vec3 colourAt(vec2 uv, int layer, float lod) {
    return textureLod(roomColour, vec3(uv, float(layer)), lod).rgb;
}

// None of the four photos sees this point, for example just behind a lamp. Ask all 25 and
// prefer those that agree on the depth and look from a similar angle.
vec3 askEveryone(vec2 a, vec3 p, float lod) {
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 25; ++i) {
        vec2 k = vec2(OFFSETS_X[i % 5], OFFSETS_Y[i / 5]);
        vec2 uv = project(p, k);
        float d = depthAt(uv, i);
        if (d <= 0.0) continue;
        float error = (d - p.z) * 36.0;
        vec2 turn = (a - k) * roomSize.xy / roomSize.z;
        float w = 1.0 / ((1.0 + error * error) * (0.0025 + dot(turn, turn)));
        sum += w * w * vec4(colourAt(uv, i, lod), 1.0);
    }
    return sum.rgb / max(sum.a, 1e-18);
}

// ---------------------------------------------------------------- all together

vec4 interior(vec2 uv, vec3 dir, float lod) {
    interiorCost = ivec2(0);
    // Write the ray as uv + slope * z, with uv in window units and z in metres.
    vec2 metres = dir.xy / max(dir.z, 1e-5);
    vec2 slope = metres * vec2(1.0, -1.0) / roomSize.xy;
    vec3 origin = vec3(uv, 0.0), ray = vec3(slope, 1.0);
    float axial = inversesqrt(1.0 + dot(metres, metres));  // depth gained per metre of ray

    // Classic interior mapping: where does the ray leave the box?
    vec2 travel = (0.5 - sign(slope) * (uv - 0.5)) / max(abs(slope), vec2(1e-7));
    float end = max(1e-4, min(roomSize.z, min(travel.x, travel.y)));

    // Follow the ray back to the plane the cameras stand on. That is its position in the grid.
    vec2 a = slope * roomSize.z - (uv - 0.5);
    Cell c = chooseCell(a);

    float z = firstSurface(c, origin, ray, end, axial);
    vec3 p = origin + ray * z;
    vec4 d = depths(c, p);

    // All four photos can be blocked by something well in front of the point. The guide was
    // built from all 25, so follow it a little further.
    if (max4(c.support * d) < z - 0.35) {
        for (int i = 0; i < 4; ++i) {
            float room = guideAt(p);
            if (room <= 0.0 || z >= end) break;
            z = min(z + min(max(room, 0.012) * axial, 0.25), end);
            p = origin + ray * z;
        }
        d = depths(c, p);
    }

    vec4 error = abs(d - z) / DEPTH_MATCH + 3.0 * (1.0 - c.support);
    vec4 w = (mix(c.weight, sqrt(c.weight), 0.4) + 0.004 * c.support) / (1.0 + error * error);
    w = mix(w, vec4(0.0), lessThanEqual(d, vec4(0.0)));

    vec2 q0 = project(p, vec2(c.kx.x, c.ky.x)), q1 = project(p, vec2(c.kx.y, c.ky.y));
    vec2 q2 = project(p, vec2(c.kx.z, c.ky.z)), q3 = project(p, vec2(c.kx.w, c.ky.w));
    w *= vec4(coverage(q0, c.layer.x, z), coverage(q1, c.layer.y, z),
              coverage(q2, c.layer.z, z), coverage(q3, c.layer.w, z));

    float total = dot(w, vec4(1.0));
    if (min4(error) > 1.25 || total < 1e-4) return vec4(askEveryone(a, p, lod), z);
    w /= total;
    return vec4(colourAt(q0, c.layer.x, lod) * w.x + colourAt(q1, c.layer.y, lod) * w.y +
                colourAt(q2, c.layer.z, lod) * w.z + colourAt(q3, c.layer.w, lod) * w.w, z);
}
`
