import * as THREE from 'three'

const { smoothstep } = THREE.MathUtils
export const seaLevel = -1.6
const hill = (x: number, z: number, w: number, d: number, h: number) =>
  h * Math.exp(-((x / w) ** 2 + (z / d) ** 2))

/** Shared by the triangulated coast, the water's depth colors and the tree line.
 * The inlet stays below sea level all the way to the pass between the ridges. */
export function elevation(x: number, z: number) {
  const u = x + 1.6 * Math.sin(z * 0.29) + 0.8 * Math.sin(z * 0.71 + x * 0.15)
  const v = z + 1.4 * Math.sin(x * 0.33)
  const ridges = Math.max(
    hill(u + 23, v + 22, 12, 15, 13),
    hill(u + 36, v + 42, 21, 18, 22),
    hill(u - 24, v + 33, 12, 18, 16),
    hill(u - 37, v + 15, 16, 14, 11),
    hill(u - 49, v + 49, 24, 17, 22),
    hill(u + 8, v + 18, 4.5, 6, 6.6),
    hill(u - 20, v + 5, 6, 9, 8),
    hill(u + 19, v - 5, 12, 12, 10),
    hill(u - 32, v - 17, 16, 12, 10),
    hill(u + 18, v + 72, 18, 14, 14),
    hill(u - 23, v + 81, 20, 16, 17),
    hill(u + 60, v + 79, 25, 20, 23),
    hill(u - 68, v + 94, 25, 16, 26),
  )
  const crags =
    Math.sin(0.95 * u + v * 0.6) * 0.52 +
    Math.sin(u * 1.74 - v * 0.55) * 0.3 +
    Math.sin(1.33 * v + 0.2 * u) * 0.45 +
    0.65 * Math.sin(u * 0.6 - v * 0.45)
  let y = seaLevel - 4.7 + ridges + crags * smoothstep(ridges, 2, 16)
  // The two foundations sit just below the decking, with exposed rock faces.
  const ledge = Math.hypot((x - 3.8) / 5.5, (z - 0.4) / 6.5) + 0.058 * crags
  const islet = Math.hypot((x + 5) / 2.4, (z + 12) / 2.2) + 0.08 * crags
  y = Math.max(y, -0.22 - 5 * smoothstep(ledge, 0.78, 1.17), -0.08 - 4 * smoothstep(islet, 0.77, 1.35))
  if ((x > -1.5 && x < 9.5 && z > -8.8 && z < 5.8) || (x > -6 && x < 0.5 && z > -13.4 && z < -6))
    y = Math.min(-0.18, y)
  return y
}

const noise = `
  float hash(vec2 p){
    vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float noise2(vec2 p){
    vec2 a=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(a),hash(a+vec2(1,0)),f.x),
      mix(hash(a+vec2(0,1)),hash(a+1.),f.x),f.y);
  }
  const vec3 sun=normalize(vec3(-.035,.061,-1.));
  const vec3 mist=vec3(.54,.94,1.47);
`
const vertex = `
  varying vec3 world;
  varying float waterDepth;
  attribute float depthToBed;
  void main(){
    world=(modelMatrix*vec4(position,1.)).xyz;
    waterDepth=depthToBed;
    gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
  }`
const finish = `
    gl_FragColor=vec4(col,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`

/** A still sky and angle-dependent ripples. No clock, cubemap, secondary
 * camera or reflection framebuffer. The sun glints move with the viewer. */
export function landscape(
  add: (g: THREE.BufferGeometry, m: THREE.Material, name: string) => THREE.Mesh,
) {
  const sky = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: vertex,
    fragmentShader:
      noise +
      `
      varying vec3 world;
      void main(){
        vec3 d=normalize(world-cameraPosition);
        float h=max(d.y,0.);
        float dist=length(d-sun);
        vec3 col=mix(mist,vec3(.018,.225,.61),smoothstep(.0,.31,h));
        vec2 uv=d.xz/(.2+h)*vec2(2.5,7.);
        float cloud=noise2(uv)*.62+noise2(uv*2.6)*.26+noise2(uv*6.)*.12;
        col=mix(col,vec3(1.85,1.62,1.27),smoothstep(.56,.72,cloud)*.82*smoothstep(.01,.14,h));
        col+=vec3(2.45,.83,.14)*exp(-dist*6.)+vec3(4.,1.8,.41)*exp(-dist*22.);
        col+=vec3(7.,5.,2.)*(1.-smoothstep(.018,.0195,dist));` +
      finish,
  })
  const dome = add(new THREE.SphereGeometry(145, 24, 12), sky, 'morning-sky')
  dome.renderOrder = -2
  const terrain = new THREE.PlaneGeometry(220, 210, 155, 147).rotateX(-Math.PI / 2).translate(0, 0, -9)
  const water = terrain.clone()
  const positions = terrain.getAttribute('position'),
    depths = [],
    colors = []
  const beach = new THREE.Color(0xf8d190),
    grass = new THREE.Color(0x91ae38)
  const rock = new THREE.Color(0x595471),
    pine = new THREE.Color(0x114546)
  const alpine = new THREE.Color(0xd4e4e3)
  for (let i = 0; i < positions.count; i++) {
    const warp = (v: number) => v * (0.58 + 0.004 * Math.abs(v))
    const x = warp(positions.getX(i)),
      z = warp(positions.getZ(i)),
      y = elevation(x, z)
    positions.setXYZ(i, x, y, z)
    water.getAttribute('position').setXYZ(i, x, 0, z)
    depths.push(seaLevel - y)
    const slope = Math.hypot(elevation(x + 0.3, z) - y, elevation(x, z + 0.3) - y) / 0.3
    const color = beach.clone().lerp(grass, smoothstep(y, seaLevel + 0.08, 0.25))
    color.lerp(pine, smoothstep(y, 1, 8) * 0.88)
    color.lerp(rock, smoothstep(slope, 0.45, 1.3) * 0.86)
    color.lerp(alpine, smoothstep(y, 12, 19) * 0.88)
    color.multiplyScalar(0.92 + 0.12 * Math.sin(x * 3.41 + z * 1.77))
    colors.push(color.r, color.g, color.b)
  }
  terrain.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  terrain.computeVertexNormals()
  add(
    terrain,
    new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }),
    'coastal-terrain',
  )
  water.translate(0, seaLevel, 0)
  water.setAttribute('depthToBed', new THREE.Float32BufferAttribute(depths, 1))
  add(
    water,
    new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader:
        noise +
        `
      varying vec3 world;
      varying float waterDepth;
      void main(){
        vec3 view=normalize(cameraPosition-world);
        vec2 p=world.xz;
        float a=noise2(p*vec2(1.4,6.1));
        float b=noise2(p*vec2(4.,17.2)+a);
        float c=noise2(p*vec2(9.,38.)+b);
        float h=max(0.,waterDepth+.17*(b-.5));
        vec3 col=mix(vec3(.035,.97,.82),vec3(.002,.142,.247),smoothstep(.1,4.2,h));
        col*=.91+.11*a+.1*b;
        vec3 n=normalize(vec3((a-.5)*.12,1.,(b-.5)*.2+(c-.5)*.11));
        vec3 ray=reflect(-view,n);
        float fresnel=pow(1.-clamp(dot(n,view),0.,1.),3.);
        vec3 reflection=mix(vec3(.006,.13,.18),vec3(.155,.47,.66),smoothstep(-.05,.28,ray.y));
        col=mix(col,reflection,.13+.62*fresnel);
        float beam=pow(max(dot(ray,sun),0.),105.);
        float glow=exp(-abs(ray.x-sun.x)*11.)*(1.-smoothstep(-.98,-.86,ray.z));
        col+=vec3(1.85,1.13,.48)*(beam*2.4+glow*(.14+smoothstep(.63,.9,b)));
        // Intersect the reflected ray with two inexpensive landmark profiles.
        float dist=(-12.-world.z)/ray.z;
        vec2 q=world.xy+dist*ray.xy;
        if(dist>0. && q.y<5.2 && abs(q.x+5.)<.74+.16*b)
          col=mix(col,q.y>3.8?vec3(1.4,.79,.19):vec3(.058,.11,.115),.64);
        dist=(-10.-world.z)/ray.z;
        q=world.xy+dist*ray.xy;
        if(dist>0. && q.y<3.1 && abs(q.x-11.)<1.9 && (q.y>2.2 || abs(abs(q.x-11.)-1.5)<.18))
          col*=.42;
        float curl=sin(h*15.+a*3.);
        float foam=(1.-smoothstep(0.,.58,h))*(.38+c*.5)+
          (1.-smoothstep(.0,1.5,h))*smoothstep(.82,1.,curl)*(.15+.4*b);
        col=mix(col,vec3(1.55,1.81,1.66),clamp(foam,0.,1.));
        col=mix(col,mist,smoothstep(46.,113.,length(cameraPosition-world)));` +
        finish,
    }),
    'sunlit-ripples',
  )

  // Deterministic clusters. Instances share one small tree mesh per layer.
  let seed = 18543
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const trees: number[] = [],
    rocks: number[] = []
  for (let i = 0; i < 2280; i++) {
    const x = random() * 93 - 46,
      z = random() * 72 - 58,
      y = elevation(x, z)
    if (x > -6.5 && x < 13.5 && z > -13.2 && z < 6.5) continue
    if (y > -0.7 && y < 11 && Math.sin(x * 0.61 + z * 0.23) + Math.cos(0.38 * z) > -0.64) {
      trees.push(x, y - 0.38, z, 0.86 + random() * 2.57)
    } else if (y > seaLevel - 0.75 && y < 1.55) rocks.push(x, y - 0.23, z, 0.36 + random() * 1.36)
  }
  const scatter = (items: number[], geo: THREE.BufferGeometry, palette: number[], name: string) => {
    const mesh = new THREE.InstancedMesh(
      geo,
      new THREE.MeshStandardMaterial({ flatShading: true }),
      items.length / 4,
    )
    const m = new THREE.Object3D()
    for (let i = 0; i < items.length; i += 4) {
      const [x, y, z, s] = items.slice(i, i + 4)
      m.position.set(x, y, z)
      m.rotation.y = i * 0.712
      m.scale.setScalar(s)
      m.updateMatrix()
      mesh.setMatrixAt(i / 4, m.matrix)
      mesh.setColorAt(i / 4, new THREE.Color(palette[(i / 4) % palette.length]))
    }
    mesh.name = name
    return mesh
  }
  const tree = new THREE.LatheGeometry(
    [
      [0, 0],
      [0.048, 0],
      [0.048, 0.22],
      [0.28, 0.17],
      [0.16, 0.44],
      [0.23, 0.39],
      [0.105, 0.66],
      [0.17, 0.61],
      [0, 1.1],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    6,
  )
  return [
    scatter(
      trees,
      tree,
      [0x053739, 0x0b533b, 0x3c711b, 0x005458, 0x23744c, 0xaaaa2c],
      'mountain-pines',
    ),
    scatter(
      rocks,
      new THREE.IcosahedronGeometry(1).scale(1, 0.69, 0.81),
      [0x676372, 0x434455, 0x9c8566],
      'shore-rocks',
    ),
  ]
}
