import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** Static peripheral scenery. The host owns the vessel, cargo, lighting and camera. */
export function makeSetting(site: 'vessel' | 'yard' | 'rail', columns: number): THREE.Group {
  const group = new THREE.Group()
  group.name = `setting-${site}`
  const length = 6.55 * THREE.MathUtils.clamp(columns, 2, 5) + 10
  const materials = {
    concrete: new THREE.MeshStandardMaterial({ color: 0x777d78, roughness: 0.96 }),
    edge: new THREE.MeshStandardMaterial({ color: 0x4a5552, roughness: 0.92 }),
    asphalt: new THREE.MeshStandardMaterial({ color: 0x575f5d, roughness: 1 }),
    white: new THREE.MeshStandardMaterial({ color: 0xb6b7a7, roughness: 0.9 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x556668, roughness: 0.76, metalness: 0.2 }),
    crane: new THREE.MeshStandardMaterial({ color: 0xb08048, roughness: 0.78, metalness: 0.12 }),
    roof: new THREE.MeshStandardMaterial({ color: 0x52615e, roughness: 0.93 }),
    wall: new THREE.MeshStandardMaterial({ color: 0x9d9f90, roughness: 0.94 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x36433f, roughness: 0.9 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x718e8b, roughness: 0.45, metalness: 0.15 }),
    cargoBlue: new THREE.MeshStandardMaterial({ color: 0x456875, roughness: 0.85, metalness: 0.08 }),
    cargoRed: new THREE.MeshStandardMaterial({ color: 0xa65c45, roughness: 0.86, metalness: 0.06 }),
    cargoSand: new THREE.MeshStandardMaterial({ color: 0xb69965, roughness: 0.9 }),
  }
  type MaterialName = keyof typeof materials
  const batches: Record<MaterialName, THREE.BufferGeometry[]> = {
    concrete: [],
    edge: [],
    asphalt: [],
    white: [],
    steel: [],
    crane: [],
    roof: [],
    wall: [],
    dark: [],
    glass: [],
    cargoBlue: [],
    cargoRed: [],
    cargoSand: [],
  }
  const box = (
    mat: MaterialName,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    rz = 0,
  ) => {
    const geo = new THREE.BoxGeometry(sx, sy, sz)
    geo.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rz)),
        new THREE.Vector3(1, 1, 1),
      ),
    )
    batches[mat].push(geo)
  }
  const rod = (mat: MaterialName, a: THREE.Vector3, b: THREE.Vector3, radius: number) => {
    const delta = b.clone().sub(a)
    const geo = new THREE.CylinderGeometry(radius, radius, delta.length(), 5)
    geo.applyMatrix4(
      new THREE.Matrix4().compose(
        a.clone().add(b).multiplyScalar(0.5),
        new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()),
        new THREE.Vector3(1, 1, 1),
      ),
    )
    batches[mat].push(geo)
  }
  const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  const warehouses = () => {
    for (const [x, width, height, z] of [
      [-35, 19, 3.8, -34],
      [-9, 22, 4.6, -36],
      [19, 20, 3.7, -34],
      [43, 16, 3.2, -35],
    ]) {
      box('wall', x, -1.48 + height / 2, z, width, height, 8)
      box('roof', x, -1.48 + height + 0.14, z, width + 0.5, 0.28, 8.4)
      box('edge', x, -1.36, z + 4.08, width, 0.22, 0.18)
      for (let dx = -width / 2 + 1; dx < width / 2; dx += 2) {
        box('steel', x + dx, -1.48 + height + 0.29, z, 0.06, 0.04, 8.1)
      }
      for (let dx = -width / 2 + 2; dx < width / 2 - 0.5; dx += 3.8) {
        box('dark', x + dx, -0.12, z + 4.02, 2.5, 2.15, 0.08)
        box('glass', x + dx, 1.5, z + 4.07, 2.3, 0.35, 0.06)
      }
    }
  }
  if (site === 'vessel') {
    const water = new THREE.ShaderMaterial({
      uniforms: {
        halfLength: { value: length * 0.5 },
        fogColor: { value: new THREE.Color() },
        fogNear: { value: 1 },
        fogFar: { value: 200 },
        fogDensity: { value: 0.001 },
      },
      fog: true,
      vertexShader: `varying vec2 p;\n#include <fog_pars_vertex>\nvoid main(){ p=position.xy; vec4 mvPosition=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*mvPosition;\n#include <fog_vertex>\n}`,
      fragmentShader: `
        varying vec2 p;
        uniform float halfLength;
        #include <fog_pars_fragment>
        float hash(vec2 q){ return fract(sin(dot(q,vec2(127.1,311.7)))*43758.5453); }
        float noise(vec2 q){ vec2 i=floor(q), f=fract(q); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y); }
        void main(){
          vec2 q=vec2(p.x,-p.y);
          // Broad tidal colour and long, wind-aligned capillary ripples.
          float broad=noise(q*.052)*.62+noise(q*.16)*.38;
          float bands=noise(vec2(q.x*.16+q.y*.04,q.y*.72));
          float warp=noise(q*.27)*2.0;
          float ripple=noise(vec2(q.x*.50+warp*.18,q.y*2.1))*.60
            +noise(vec2(q.x*1.15,q.y*4.7+warp))*.28
            +noise(vec2(q.x*2.0,q.y*7.2))*.12;
          float swell=sin(q.y*2.6+q.x*.18+warp*2.0)*.5+.5;
          vec3 col=mix(vec3(.018,.071,.089),vec3(.055,.177,.176),broad*.64+bands*.20+ripple*.16);
          col += vec3(.014,.027,.024)*(ripple-.42);
          // Fractured, view-dependent highlights; soft and restrained, without white noise.
          vec3 viewDir=normalize(cameraPosition-vec3(q.x,-1.48,q.y));
          vec3 sunDir=normalize(vec3(-18.0,30.0,14.0));
          vec3 halfDir=normalize(viewDir+sunDir);
          float slope=(ripple-.5)*.16+(swell-.5)*.025;
          vec3 normal=normalize(vec3((bands-.5)*.055,1.0,slope));
          float spec=pow(max(dot(normal,halfDir),0.0),46.0);
          float breaks=smoothstep(.46,.68,ripple*.7+bands*.3);
          col+=vec3(.22,.19,.135)*spec*breaks*.12;
          col+=vec3(.025,.038,.035)*smoothstep(.63,.85,ripple)*(.3+bands*.7);
          // Soft quay shadow and irregular waterline darkening around the hull.
          float shore=exp(-max(q.y+17.05,0.0)*.50)*step(-17.05,q.y);
          col*=1.0-shore*.24;
          float side=abs(q.y);
          float hullSpan=1.0-smoothstep(halfLength-2.0,halfLength+1.2,abs(q.x));
          float hullShade=exp(-pow(max(side-3.1,0.0)*.48,2.0))*hullSpan;
          col*=1.0-hullShade*.24;
          // A few broken streaks outside the hull, not a continuous foam ring.
          float wake=exp(-pow((side-3.65)*2.0,2.0))*hullSpan;
          float fleck=smoothstep(.60,.77,noise(vec2(q.x*.8,q.y*2.3))*.65+ripple*.35);
          col+=vec3(.20,.25,.22)*wake*fleck*.25;
          gl_FragColor=vec4(col,1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    })
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), water)
    sea.rotation.x = -Math.PI / 2
    sea.position.y = -1.48
    sea.name = 'harbor-water'
    group.add(sea)
    // Quay sits beyond the vessel's turning circle, leaving open water in front.
    box('concrete', 0, -1.16, -28, 126, 0.64, 22)
    box('edge', 0, -1.33, -17.02, 126, 0.95, 0.36)
    box('white', 0, -0.83, -17.55, 126, 0.06, 0.16)
    box('asphalt', 0, -0.82, -25.0, 126, 0.04, 4.2)
    for (let x = -58; x <= 58; x += 5) {
      box('white', x, -0.79, -25, 2.3, 0.025, 0.08)
      box('dark', x, -0.54, -17.75, 0.42, 0.55, 0.42)
      box('dark', x, -0.23, -17.75, 0.62, 0.15, 0.48)
    }
    warehouses()
    // Quay slabs, drainage and safety edges add scale without extra meshes.
    for (let x = -60; x <= 60; x += 4) {
      box('edge', x, -0.831, -20.5, 0.035, 0.018, 5.4)
      box('edge', x, -0.8, -27.35, 0.55, 0.02, 0.12)
    }
    for (let x = -60; x < 60; x += 1.2) {
      box('crane', x, -0.785, -18.3, 0.55, 0.025, 0.15)
    }
    // Stacks sit behind the working lane and do not enter the ship's water.
    const cargo = (x: number, z: number, y: number, mat: 'cargoBlue' | 'cargoRed' | 'cargoSand') => {
      box(mat, x, y, z, 5.6, 1.8, 2.15)
      for (let dx = -2.55; dx <= 2.55; dx += 0.31) {
        box('steel', x + dx, y, z + 1.08, 0.035, 1.7, 0.025)
      }
      for (const dx of [-2.74, 2.74]) box('edge', x + dx, y, z + 1.09, 0.075, 1.75, 0.04)
      box('white', x + 1.8, y + 0.35, z + 1.105, 0.55, 0.08, 0.025)
    }
    for (const [x, z, mat] of [
      [-53, -29, 'cargoBlue'],
      [-47, -29, 'cargoRed'],
      [-41, -29, 'cargoSand'],
      [1, -29, 'cargoSand'],
      [7, -29, 'cargoBlue'],
      [13, -29, 'cargoRed'],
      [35, -29, 'cargoBlue'],
      [41, -29, 'cargoSand'],
      [47, -29, 'cargoRed'],
    ] as const)
      cargo(x, z, 0.1, mat)
    cargo(-47, -29, 1.93, 'cargoSand')
    cargo(7, -29, 1.93, 'cargoRed')
    cargo(41, -29, 1.93, 'cargoBlue')
    // A compact terminal tractor, cab glazing and wheels on the far side of the road.
    for (const x of [-18, 21]) {
      box('cargoSand', x, -0.43, -27.2, 2.0, 0.55, 1.0)
      box('white', x + 0.56, 0.03, -27.2, 0.8, 0.65, 0.92)
      box('glass', x + 0.57, 0.12, -26.72, 0.62, 0.34, 0.035)
      for (const dx of [-0.65, 0.65])
        for (const dz of [-0.48, 0.48]) box('dark', x + dx, -0.65, -27.2 + dz, 0.38, 0.38, 0.18)
    }
    // Slender gantry cranes: A-frame legs, lattice bracing, boom, trolley and cables.
    for (const cx of [-32, -3, 27]) {
      const front = -19.5,
        back = -25.8
      for (const z of [front, back]) {
        rod('crane', vec(cx - 3.0, -0.8, z), vec(cx - 1.65, 8.3, z), 0.13)
        rod('crane', vec(cx + 3.0, -0.8, z), vec(cx + 1.65, 8.3, z), 0.13)
        rod('crane', vec(cx - 2.4, 3.0, z), vec(cx + 2.4, 3.0, z), 0.075)
        rod('crane', vec(cx - 2.4, 3.0, z), vec(cx + 1.65, 8.3, z), 0.055)
        rod('crane', vec(cx + 2.4, 3.0, z), vec(cx - 1.65, 8.3, z), 0.055)
        box('dark', cx - 3.0, -0.65, z, 1.0, 0.3, 0.65)
        box('dark', cx + 3.0, -0.65, z, 1.0, 0.3, 0.65)
      }
      for (const dx of [-1.65, 1.65]) {
        rod('crane', vec(cx + dx, 8.3, front + 3), vec(cx + dx, 8.3, back - 1), 0.13)
        rod('steel', vec(cx + dx, 8.85, front + 3), vec(cx + dx, 8.85, back - 1), 0.075)
        for (let z = front + 2; z > back - 1; z -= 1.25) {
          rod('steel', vec(cx + dx, 8.3, z), vec(cx + dx, 8.85, z - 1.15), 0.035)
        }
      }
      box('steel', cx, 8.2, front + 1.4, 3.6, 0.35, 0.8)
      box('glass', cx + 1.05, 7.6, front + 1.4, 1.1, 0.85, 0.8)
      for (const dx of [-0.9, 0.9])
        rod('dark', vec(cx + dx, 8.0, front + 1.4), vec(cx + dx, 3.8, front + 1.4), 0.025)
      box('crane', cx, 3.7, front + 1.4, 2.2, 0.18, 0.28)
    }
    // Small distant working craft, well clear of the user's vessel.
    for (const [x, z, scale] of [
      [-46, -10, 1],
      [48, -6, 0.7],
    ]) {
      box('dark', x, -1.2, z, 4.2 * scale, 0.5 * scale, 1.2 * scale)
      box('white', x - 0.4 * scale, -0.72, z, 1.6 * scale, 0.6 * scale, 0.9 * scale)
      box('glass', x - 0.2 * scale, -0.42, z, 0.8 * scale, 0.28 * scale, 0.92 * scale)
      rod('steel', vec(x - 0.5 * scale, -0.35, z), vec(x - 0.5 * scale, 0.8 * scale, z), 0.035)
    }
    const mountain = new THREE.Shape()
    mountain.moveTo(-130, -1.5)
    for (const [x, y] of [
      [-130, 2],
      [-110, 5],
      [-95, 3],
      [-75, 8],
      [-58, 4],
      [-42, 7],
      [-18, 3],
      [0, 6],
      [20, 3],
      [39, 7],
      [60, 4],
      [82, 8],
      [105, 3],
      [130, 5],
    ])
      mountain.lineTo(x, y)
    mountain.lineTo(130, -1.5)
    const hills = new THREE.Mesh(
      new THREE.ShapeGeometry(mountain),
      new THREE.MeshStandardMaterial({ color: 0x859a96, roughness: 1, side: THREE.DoubleSide }),
    )
    hills.position.z = -95
    group.add(hills)
  } else {
    // Ground is just below the host's central platform, with markings outside it.
    box('asphalt', 0, -1.58, 0, 260, 0.2, 260)
    for (const z of [-25, 25]) {
      box('concrete', 0, -1.46, z, 130, 0.04, 5)
      for (let x = -60; x <= 60; x += 6) box('white', x, -1.43, z, 2.8, 0.02, 0.12)
    }
    for (const x of [-55, 55]) {
      box('concrete', x, -1.46, 0, 5, 0.04, 45)
      for (let z = -18; z <= 18; z += 6) box('white', x, -1.43, z, 0.12, 0.02, 2.8)
    }
    warehouses()
    for (let x = -48; x <= 48; x += 12) {
      box('white', x, -1.43, -18, 0.12, 0.02, 4)
      box('white', x, -1.43, 18, 0.12, 0.02, 4)
    }
  }
  for (const key of Object.keys(batches) as MaterialName[]) {
    const pieces = batches[key]
    if (pieces.length === 0) {
      materials[key].dispose()
      continue
    }
    const geometry = mergeGeometries(pieces)
    for (const piece of pieces) piece.dispose()
    if (geometry) {
      const mesh = new THREE.Mesh(geometry, materials[key])
      mesh.name = `setting-${key}`
      mesh.castShadow = true
      mesh.receiveShadow = true
      group.add(mesh)
    }
  }
  return group
}
