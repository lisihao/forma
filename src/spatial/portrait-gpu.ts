import type { Camera } from './interior'
import type { PortraitMesh, PortraitRenderer, RoomDepth, FigureLight } from './portrait-types'

// A small orthographic shadow map follows the pelvis. Both passes see exactly
// the same skinned geometry, including the eyelids, lap, hands and knit sleeves.
const lightSpace = `
uniform vec3 pivot;
uniform float keySide;
vec3 lightSpace(vec3 p) {
  vec3 f=normalize(vec3(keySide*.84,.76,-.66));
  vec3 r=normalize(cross(vec3(0.,1.,0.),f));
  vec3 up=cross(f,r);
  vec3 v=p-pivot;
  return vec3(dot(v,r),dot(v,up),-dot(v,f))/1.11;
}`
const shadowVertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 world;
${lightSpace}
void main(){gl_Position=vec4(lightSpace(world),1.);}`
const shadowFragment = `#version 300 es
precision highp float;
void main(){}`
const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 world;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 ink;
layout(location=3) in vec3 uv;
uniform vec3 eye;
uniform vec4 lens;
uniform vec4 axes;
out vec3 vn,vc,vt,dir,shadeAt;
${lightSpace}
out float metres;
void main(){
 vec3 q=world-eye;
 float z=q.z*axes.y-q.x*axes.x;
 vec2 a=vec2(q.x*axes.y+q.z*axes.x,q.y*axes.w+z*axes.z);
 metres=z*axes.w-q.y*axes.z;
 vec2 p=vec2(lens.x*2.-1.,1.-lens.y*2.)*metres + 2.*a*lens.z*vec2(1.,lens.w);
 gl_Position=vec4(p,metres*1.0001-.052,metres);
 vn=normal;vc=ink;vt=uv;dir=-q;
 shadeAt=lightSpace(world)*.5+.5;
}`
const fragment = `#version 300 es
precision highp float;
in vec3 vn,vc,vt,dir,shadeAt;
uniform highp sampler2DShadow contacts;
uniform float keySide;
float visibility(float key){
  vec3 p=shadeAt;
  p.z-=.0017+.0042*(1.-abs(key));
  vec2 texel=1./vec2(textureSize(contacts,0));
  float sum=0.;
  for(int i=-1;i<=1;++i)for(int j=-1;j<=1;++j)
    sum+=texture(contacts,vec3(p.xy+vec2(float(i),float(j))*texel*1.78,p.z));
  return mix(1.,sum/9.,smoothstep(.08,.43,key));
}
in float metres;
uniform sampler2D skin;
uniform highp sampler2D depthMap;
uniform vec2 viewport;
out vec4 color;
void main(){
 vec2 st=gl_FragCoord.xy/viewport;
 float wall=texture(depthMap,vec2(st.x,1.-st.y)).r;
 if(wall>.0001&&wall+.003<metres)discard;
 vec3 n=normalize(vn),v=normalize(dir);
 vec3 l=normalize(vec3(keySide*.84,.76,-.66));
 vec3 fill=normalize(vec3(-keySide*.58,.36,-.38));
 vec3 edge=normalize(vec3(keySide*.86,.64,.32));
 vec3 base=mix(vc,texture(skin,vt.xy).rgb,vt.z);
 float key=dot(n,l);
 float soft=smoothstep(-.6,1.,key);
 float wrap=max(0.,dot(n,fill));
 float rim=pow(max(0.,dot(n,edge)),2.6)*(.85-.65*max(0.,dot(n,v)));
 float gloss=pow(max(0.,dot(n,normalize(l+v))),28.);
 float tex=clamp(vt.z,0.,1.);
 vec3 light=vec3(.61,.607,.604)+vec3(.435,.419,.391)*soft+.091*wrap;
 light=mix(light,vec3(.814,.805,.808)+.213*soft+.063*wrap,tex);
 float shade=visibility(key);
 vec3 albedo=base*light*mix(vec3(.784,.771,.753),vec3(1.),shade);
 albedo+=vec3(1.,.872,.713)*rim*(.08+.115*(1.-base.r))+.023*gloss*shade;
 color=vec4(clamp(albedo,0.,1.),1.);
}`

/** Composites against the exact published colour frame's camera-forward depth.
 * The opaque mesh owns its own depth buffer. The photo remains on its original canvas. */
export function createPortraitGpu(
  canvas: HTMLCanvasElement,
  mesh: PortraitMesh,
  texture: ImageData,
): PortraitRenderer {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
    premultipliedAlpha: true,
  })
  if (!gl) throw Error('无法创建人物图形上下文')
  const dispose: (() => void)[] = []
  const stop = () => {
    while (dispose.length) dispose.pop()!()
  }
  try {
    const compile = (vertex: string, fragment: string) => {
      const program = gl.createProgram()
      if (!program) throw Error('无法建立人物着色器')
      dispose.push(() => gl.deleteProgram(program))
      for (const [type, source] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ] as const) {
        const shader = gl.createShader(type)
        if (!shader) throw Error('无法创建人物着色器')
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
          throw Error(gl.getShaderInfoLog(shader) ?? '编译着色器失败')
        gl.attachShader(program, shader)
        gl.deleteShader(shader)
      }
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw Error(gl.getProgramInfoLog(program) ?? '着色器连接失败')
      return program
    }
    const depthProgram = compile(shadowVertex, shadowFragment)
    const program = compile(vertex, fragment)
    gl.useProgram(program)
    const uniform = (name: string) => gl.getUniformLocation(program, name)
    const dynamic: WebGLBuffer[] = []
    const inputs = [mesh.positions, mesh.normals, mesh.colors, mesh.uv, mesh.indices]
    inputs.forEach((data, i) => {
      const b = gl.createBuffer()
      if (!b) throw Error('人物缓冲区分配失败')
      dispose.push(() => gl.deleteBuffer(b))
      const type = i === 4 ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER
      gl.bindBuffer(type, b)
      gl.bufferData(type, data as BufferSource, i < 2 ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW)
      if (i === 4) return
      if (i < 2) dynamic.push(b)
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 3, i === 2 ? gl.UNSIGNED_BYTE : gl.FLOAT, i === 2, 0, 0)
    })
    for (let i = 0; i < 2; i++) {
      const t = gl.createTexture()
      if (!t) throw Error('人物纹理分配失败')
      dispose.push(() => gl.deleteTexture(t))
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.uniform1i(uniform(i ? 'depthMap' : 'skin'), i)
      const param = (k: number, v: number) => gl.texParameteri(gl.TEXTURE_2D, k, v)
      param(gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      param(gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      param(gl.TEXTURE_MAG_FILTER, i ? gl.NEAREST : gl.LINEAR)
      param(gl.TEXTURE_MIN_FILTER, i ? gl.NEAREST : gl.LINEAR_MIPMAP_LINEAR)
      if (!i) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texture)
        gl.generateMipmap(gl.TEXTURE_2D)
      }
    }
    const resolution = 1024
    const lightDepth = gl.createTexture(),
      framebuffer = gl.createFramebuffer()
    dispose.push(
      () => gl.deleteFramebuffer(framebuffer),
      () => gl.deleteTexture(lightDepth),
    )
    if (!lightDepth || !framebuffer) throw Error('人物阴影缓冲区分配失败')
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, lightDepth)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, resolution, resolution)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL)
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, lightDepth, 0)
    gl.drawBuffers([gl.NONE])
    gl.readBuffer(gl.NONE)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error('人物阴影缓冲区不可用')
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.uniform1i(uniform('contacts'), 2)
    gl.activeTexture(gl.TEXTURE1)
    const shadowCenter = gl.getUniformLocation(depthProgram, 'pivot')
    const shadowSide = gl.getUniformLocation(depthProgram, 'keySide')
    const center = uniform('pivot'),
      side = uniform('keySide')
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.clearColor(0, 0, 0, 0)
    const clear = () => gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const empty = { width: 1, height: 1, depth: new Float32Array(1) }
    let last: RoomDepth | undefined
    const eye = uniform('eye'),
      lens = uniform('lens'),
      axes = uniform('axes'),
      viewport = uniform('viewport')
    const draw = (camera: Camera, room: RoomDepth = empty, light?: FigureLight) => {
      if (!dispose.length || gl.isContextLost()) throw Error('人物渲染已停止')
      clear()
      if (camera.mode === 'plan') return
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.uniform2f(viewport, canvas.width, canvas.height)
      gl.uniform3f(eye, camera.x, camera.y, camera.z)
      gl.uniform4f(lens, camera.u, camera.v, camera.f, camera.aspect)
      const y = camera.yaw ?? 0
      gl.uniform4f(axes, Math.sin(y), Math.cos(y), Math.sin(camera.tilt), Math.cos(camera.tilt))
      if (room !== last) {
        if (room.width * room.height !== room.depth.length || Math.min(room.width, room.height) < 1)
          throw Error('无效的场景深度图')
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.R32F,
          room.width,
          room.height,
          0,
          gl.RED,
          gl.FLOAT,
          room.depth as Float32Array<ArrayBuffer>,
        )
        last = room
      }
      for (let i = 0; i < 2; i++) {
        gl.bindBuffer(gl.ARRAY_BUFFER, dynamic[i])
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, inputs[i] as BufferSource)
      }
      const c = light?.center ?? { x: 0, y: 0.83, z: 0 },
        dir = light?.right ? 1 : -1
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
      gl.useProgram(depthProgram)
      gl.viewport(0, 0, resolution, resolution)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      gl.uniform3f(shadowCenter, c.x, c.y, c.z)
      gl.uniform1f(shadowSide, dir)
      gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.useProgram(program)
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.uniform3f(center, c.x, c.y, c.z)
      gl.uniform1f(side, dir)
      gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0)
    }
    return { kind: 'gpu', draw, clear, stop }
  } catch (e) {
    stop()
    throw e
  }
}
