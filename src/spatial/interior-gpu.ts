import { frame, project, type Camera, type FrameSpec, type XY } from './interior'
import { packAssembly } from './upholstery'
import type { InteriorFactory, InteriorFrame, InteriorHit, InteriorRenderer } from './interior-backend'

// The rasterizer clips each ray-marched primitive to its projected envelope. All
// depth values use the unnormalised camera ray, hence camera-forward metres.
const vertex = `#version 300 es
precision highp float;
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`
const common = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 resolution; uniform vec4 camera; uniform vec4 lens; uniform int mode;
uniform vec3 axes; // yaw sine, cosine, tilt
layout(location=0) out vec4 colorOut; layout(location=1) out vec4 infoOut;
void ray(out vec3 ro,out vec3 rd){
 vec2 uv=vec2(gl_FragCoord.x/resolution.x,1.-gl_FragCoord.y/resolution.y);
 float x=(uv.x-lens.x)/lens.z, h=(lens.y-uv.y)/(lens.z*lens.w);
 vec3 right=vec3(axes.y,0.,axes.x), forward=vec3(-axes.x,0.,axes.y);
 if(mode==1){ro=camera.xyz+vec3(x,0.,h);rd=vec3(0.,-1.,0.);}
 else {float s=sin(axes.z),c=cos(axes.z);ro=camera.xyz;rd=right*x+forward*(c+s*h)+vec3(0.,c*h-s,0.);}
}
vec4 info(float owner,float piece,float d){float n=clamp(d/64.,0.,0.99998474)*65535.;return vec4(owner/255.,piece/255.,floor(n/256.)/255.,mod(floor(n),256.)/255.);}
float dep(float t){return clamp(t/(1.+t),0.,0.999999);}
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
float box2(vec2 p){return length(max(p,0.))+min(max(p.x,p.y),0.);}
uniform sampler2D routeData; uniform int routeCount; uniform vec4 room;
float aisle(vec2 p,out float along){float best=1e6, walked=0.;along=0.;if(routeCount==0)return best;vec2 a=texelFetch(routeData,ivec2(0,0),0).xy; if(routeCount==1){along=0.;return length(p-a)-room.z*.5;}for(int i=1;i<512;i++){if(i>=routeCount)break;vec2 b=texelFetch(routeData,ivec2(i,0),0).xy,v=b-a;float len=length(v),t=clamp(dot(p-a,v)/max(dot(v,v),.000001),0.,1.);float d=length(p-a-t*v);if(d<best){best=d;along=walked+t*len;}walked+=len;a=b;}return best-room.z*.5;}
`
const backdrop =
  common +
  `
uniform sampler2D photo; uniform vec4 source; uniform vec4 sourceLens;
uniform int guides; uniform int sampleRoom; uniform int shadowCount;
uniform sampler2D shadowData;
void main(){vec3 ro,rd;ray(ro,rd);float floorT=rd.y<-.00001?-ro.y/rd.y:10000.;float t=floorT;
 if(mode==0){float bt=rd.z>.00001?(room.y-ro.z)/rd.z:10000.;float st=abs(rd.x)>.00001?((rd.x>0.?room.x:0.)-ro.x)/rd.x:10000.;t=min(t,min(bt>0.?bt:10000.,st>0.?st:10000.));}
 vec3 p=ro+rd*t;vec3 col;
 if(mode==2){col=vec3(.955,.945,.921)*(0.96+.04*clamp(.46-rd.y*1.2,0.,1.));}
 else if(mode==1){float d=box2(abs(p.xz-room.xy*.5)-room.xy*.5);col=d>.068?vec3(.912,.909,.877):d>=0.?vec3(.279,.307,.289):vec3(.83,.76,.65);if(d<0.&&sampleRoom==1&&p.x>room.x*.159&&p.x<room.x*.859&&p.z>room.y*.128&&p.z<room.y*.878)col=vec3(.881,.834,.74);col*=.99+.02*noise(p.xz*200.);}
 else {vec3 q=p-source.xyz;float sy=sin(sourceLens.w),cy=cos(sourceLens.w);float d=max(.0001,q.z*cy-q.x*sy);vec2 uv=vec2(source.w+sourceLens.x*(q.x*cy+q.z*sy)/d,sourceLens.y-sourceLens.x*q.y*sourceLens.z/d);
 if(sampleRoom==1){uv.x=1.-abs(1.-abs(uv.x));}
 if(sampleRoom==1&&uv.y>1.){float ex=uv.y-1.;uv=vec2(clamp(uv.x+.053*sin(16.*ex),0.,1.),.999-abs(mod(ex+.084,.168)-.084));}
 col=texture(photo,clamp(uv,vec2(.001),vec2(.999))).rgb;
 if(sampleRoom==1&&uv.y<0.){float t=smoothstep(0.,.08,-uv.y);col=mix(col,vec3(.832,.739,.635)+.022*noise(uv*130.),t);}
 if(sampleRoom==0&&(uv.x<0.||uv.x>1.||uv.y<0.||uv.y>1.))col=vec3(.895,.899,.874);
 }
 if(floorT<9999.&&abs(t-floorT)<.001){float baseShadow=0.,sunShadow=0.,contactShadow=0.;for(int i=0;i<220;i++){if(i>=shadowCount)break;vec4 a=texelFetch(shadowData,ivec2(i,0),0),b=texelFetch(shadowData,ivec2(i,1),0);vec2 v=p.xz-a.xy;vec2 local=vec2(dot(v,b.xy),dot(v,vec2(-b.y,b.x)));if(abs(b.w)>1.5){float r=length(local)-a.z*.81;contactShadow=max(contactShadow,.30*(1.-smoothstep(0.,.026,r))+.13*(1.-smoothstep(0.,.083,r)));continue;}float height=clamp(b.z,0.,.36);float dist=box2(abs(local)-a.zw+.058)-.058;float occlusion=(1.-smoothstep(-.16,.112+height*.94,dist))*.45+(1.-smoothstep(-.08,.44+height*.7,dist))*.15;baseShadow=max(baseShadow,occlusion);vec2 offset=vec2(.32*sign(b.w),.07);vec2 shift=vec2(dot(offset,b.xy),dot(offset,vec2(-b.y,b.x)));float castShadow=box2(abs(local-shift)-a.zw+.06)-.06;sunShadow=max(sunShadow,(1.-smoothstep(-.145,.255,castShadow))*.24);contactShadow=max(contactShadow,(1.-smoothstep(-.022,.025+height*1.08,dist))*.38*(1.-smoothstep(.02,.11,height)));}col*=(1.-baseShadow)*(1.-sunShadow)*(1.-contactShadow);
 if(guides>0&&p.x>=0.&&p.x<=room.x&&p.z>=0.&&p.z<=room.y){float along;float d=aisle(p.xz,along);float aa=max(.004,min(.025,t/(lens.z*resolution.x)));vec3 ink=guides==2?vec3(.88,.125,.052):vec3(.065,.43,.33);float mask=1.-smoothstep(.0,aa,d);col=mix(col,ink,mask*(guides==2?.3:.13));float border=1.-smoothstep(.003,.012+aa,abs(d));float dash=1.-smoothstep(.12,.15,mod(along,.23));col=mix(col,guides==2?ink:vec3(1.,.991,.94),border*dash*.9);}}
 colorOut=vec4(col,1.);infoOut=info(0.,0.,min(t,63.99));gl_FragDepth=dep(t);
}`
const objectShader =
  common +
  `
uniform vec3 pos,halfSize,axisU,axisV,axisW,albedo;uniform vec4 shape; // radius puff form finish
uniform vec4 meta; // owner piece alert stitch
uniform int guides;uniform float lightSide;
uniform int neighborCount; uniform vec4 neighborBox[12],neighborHalf[12],neighborU[12],neighborV[12],neighborW[12];
uniform int sampleRoom;
vec3 local(vec3 p){return vec3(dot(p,axisU),dot(p,axisV),dot(p,axisW));}
float sdf(vec3 p){vec3 b=abs(p)-halfSize;float form=shape.z;
 if(form>2.5&&form<3.5){float r=halfSize.x*(.81+.19*clamp(p.y/halfSize.y,-1.,1.));return box2(vec2(length(p.xz)-r,b.y)+.0014)-.0014;}
 if(form>3.5){return (box2(vec2(b.x,length(vec2(p.y*halfSize.z/halfSize.y,p.z))-halfSize.z)+min(shape.x,.04))-min(shape.x,.04))*.82;}
 if(shape.y>0.){float u=p.x/halfSize.x;bool seat=form>.5&&form<1.5;float v=seat?p.z/halfSize.z:p.y/halfSize.y;float f=clamp(1.-u*u,0.,1.),g=clamp(1.-v*v,0.,1.);float pad=shape.y*(1.-f*g);if(meta.w>0.){float sx=2./meta.w;float rx=mod(u+sx*.5,sx)-sx*.5,ry=mod(v+.5,1.)-.5,dist=rx*rx+ry*ry;pad+=max(0.,1.-dist*8.)*.006+pow(max(0.,1.-dist*110.),2.)*.012+pow(max(0.,1.-abs(rx)*62.),2.)*.003+pow(max(0.,1.-abs(ry)*51.),2.)*.0024;}if(seat){b.y+=pad;b.z+=shape.y*.26*(1.-f);b.x+=shape.y*.3*(1.-g);}else{b.z+=pad;b.y+=shape.y*.39*(1.-f);b.x+=shape.y*.52*(1.-g);}}
 vec3 q=b+shape.x;return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-shape.x;}
void main(){vec3 ro,rd;ray(ro,rd);vec3 o=local(ro-pos),d=local(rd);vec3 inv=1./(mix(vec3(-1.),vec3(1.),greaterThanEqual(d,vec3(0.)))*max(abs(d),vec3(.000001)));vec3 a=(-halfSize-o)*inv,b=(halfSize-o)*inv;vec3 lo=min(a,b),hi=max(a,b);float near=max(max(lo.x,lo.y),lo.z),far=min(min(hi.x,hi.y),hi.z);float t=max(.0001,near);if(far<t)discard;
 vec3 q=vec3(0.);bool hit=false;for(int i=0;i<48;i++){q=o+d*t;float sd=sdf(q);if(sd<.00035){hit=true;break;}t+=sd*.84/max(length(d),.00001);if(t>far+.001)break;}if(!hit)discard;
 float e=.0005;vec3 n=normalize(vec3(sdf(q+vec3(e,0,0))-sdf(q-vec3(e,0,0)),sdf(q+vec3(0,e,0))-sdf(q-vec3(0,e,0)),sdf(q+vec3(0,0,e))-sdf(q-vec3(0,0,e))));
 vec3 p=ro+rd*t;vec3 sun=normalize(vec3(-.81*lightSide,.73,-.38));vec3 eye=normalize(-rd);bool leather=shape.w==1.;bool metal=shape.w==2.;bool cloth=shape.w==0.||shape.w==4.;bool padded=shape.z>.5&&shape.z<2.5;bool seat=shape.z>.5&&shape.z<1.5;
 vec3 warp=seat?q.xzy:q;vec3 nn=seat?n.xzy:n;float U=warp.x+warp.z*abs(nn.x),V=warp.y+warp.z*abs(nn.y);vec2 tex=vec2(U,V);float baseU=U+.67*halfSize.x+.325*pos.y;
 float px=mode==1?1./(lens.z*resolution.x):t/(lens.z*resolution.x);float detail=clamp(.002/max(px,.0001),0.,1.);
 float g=hash(floor(tex*vec2(611.,668.)))-.5;float fine=hash(floor(tex*vec2(1607.,1491.)))-.5;
 float grain=(noise(vec2(baseU*8.,V*9.))-.5)*.06+(noise(tex*vec2(31.,33.))-.5)*.027+(g+.5*fine)*(leather?.063:.09)*(.58+.42*detail);
 if(cloth){float ribs=shape.w==4.?127.:451.;float strand=1.-smoothstep(.28,.48,abs(fract((U+.003*(noise(tex*3.)-.5))*ribs+.5)-.5));grain+=(strand-.72)*clamp(1./(ribs*1.9*max(px,.0001)),0.,1.)*(shape.w==4.?.165:.074);}
 float sheen=1.;
 if(padded){float h=seat?halfSize.z:halfSize.y;float ex=max(halfSize.x-abs(warp.x),0.),ey=max(h-abs(warp.y),0.);float reach=min(ex,ey),across=ex<ey?warp.y+.5*warp.z:warp.x+.3*warp.z;float stress=pow(clamp(1.-reach/.22,0.,1.),4.);float u0=across+.017*(noise(vec2(across*8.,reach*15.))-.5)+reach*(noise(vec2(across*4.,1.))-.5);float fold=stress*((noise(vec2(u0*114.,reach*8.))-.5)+.67*(noise(vec2(u0*195.,reach*15.))-.5))*(leather?.16:.10);float low=noise(vec2(baseU*10.,V*13.))-.5;vec3 bump=vec3(fold+g*.038,low*.098+fold*.46,low*.11+fold*.34);n=normalize(n+(seat?bump.xzy:bump));grain+=fold*.46+low*.034;sheen=.88+.42*noise(tex*vec2(42.,39.))+fine*.2;}
 vec3 N=normalize(axisU*n.x+axisV*n.y+axisW*n.z);float light=dot(N,sun);float up=clamp((N.y+.2)/1.2,0.,1.);float bounce=clamp(.55-.48*N.z-.25*N.x,0.,1.);float fres=pow(1.-max(0.,dot(N,eye)),4.);
 float trim=1.,edgeLight=0.;if(shape.z<2.5||shape.z>3.5){vec3 edge=abs(q)-halfSize;float middle=edge.x+edge.y+edge.z-min(edge.x,min(edge.y,edge.z))-max(edge.x,max(edge.y,edge.z));float path=padded?(abs(seat?n.y:n.z)-.565)*max(shape.x,.009):middle+shape.x*1.06;float aa=clamp(px,.00038,.0038);float sharp=1.-smoothstep(.0002,.00165+aa,abs(path));float raised=1.-smoothstep(.0001,.00195+aa,abs(path-.0032));trim-=(padded?.27:.093)*sharp;edgeLight+=(padded?.047:.019)*raised;float stitches=(1.-smoothstep(0.,.0008+aa,abs(path-.0066)));trim-=(padded?.11:.04)*stitches*(.7+.3*hash(vec2(floor((U+V)*260.),13.)));if(meta.w<0.){float spacing=max(.04,2.*halfSize.x/-meta.w);float seamX=abs(mod(q.x+halfSize.x+spacing*.5,spacing)-spacing*.5);trim-=.14*(1.-smoothstep(.00035,.0017+aa,seamX))*smoothstep(.018,.09,halfSize.x-abs(q.x));}}
 float inner=1.,outer=1.,visibility=1.;
 for(int i=0;i<12;i++){if(i>=neighborCount)break;vec4 b=neighborBox[i],h=neighborHalf[i];vec3 delta=p-b.xyz;vec3 U0=neighborU[i].xyz,V0=neighborV[i].xyz,W0=neighborW[i].xyz;vec3 d0=vec3(dot(delta,U0),dot(delta,V0),dot(delta,W0));vec3 nd=vec3(dot(N,U0),dot(N,V0),dot(N,W0));vec3 edge=abs(d0)-h.xyz;float margin=max(edge.x,max(edge.y,edge.z));if(margin<.44){vec3 q1=abs(d0+nd*.034)-h.xyz+b.w;float sd1=length(max(q1,0.))+min(max(q1.x,max(q1.y,q1.z)),0.)-b.w;vec3 q2=abs(d0+nd*.187)-h.xyz+b.w;float sd2=length(max(q2,0.))+min(max(q2.x,max(q2.y,q2.z)),0.)-b.w;if(margin<.076)inner=min(inner,max(sd1,0.)/.034);outer=min(outer,max(sd2,0.)/.187);}vec3 ls=vec3(dot(sun,U0),dot(sun,V0),dot(sun,W0));vec3 inv=1./(mix(vec3(-1.),vec3(1.),greaterThanEqual(ls,vec3(0.)))*max(abs(ls),vec3(.00001)));vec3 a=(-h.xyz-d0)*inv,c=(h.xyz-d0)*inv;vec3 lo=min(a,c),hi=max(a,c);float near=max(max(lo.x,lo.y),lo.z),far=min(min(hi.x,hi.y),hi.z);if(margin<.99&&far>=max(near,.009)&&near<1.4){float coverage=smoothstep(0.,.035+.23*max(near,0.),far-max(near,0.));visibility=min(visibility,1.-coverage);}}
 float occlusion=(.64+.36*sqrt(min(inner,1.)))*(.72+.28*min(outer,1.))*(.80+.20*smoothstep(0.,.32,p.y));vec3 reflectDir=reflect(-eye,N);vec3 col;
 if(metal){float window=smoothstep(.14,.33,-reflectDir.x)*smoothstep(-.32,-.1,reflectDir.y);float soft=smoothstep(-.85,.08,reflectDir.y)-smoothstep(.08,.34,reflectDir.y);float glint=pow(max(0.,dot(reflectDir,sun)),16.)+pow(max(0.,-reflectDir.x),16.);col=vec3(.735,.694,.653)*(.47+.66*soft+.38*window+.73*glint+.25*fres)*occlusion;}
 else {vec3 ambient=vec3(.62,.538,.484)+vec3(.146,.159,.154)*up+vec3(.177,.166,.161)*bounce;vec3 key=vec3(.315,.327,.32)*(clamp(light*.88+.20,0.,1.)*(.32+.68*visibility));float spec=max(0.,dot(normalize(sun+eye),N));float broad=pow(spec,4.),polish=pow(spec,16.);float specular=leather?.038*broad+.078*polish+.115*pow(polish,4.):shape.w==3.?.13*polish:.052*broad+.027*polish;float window=smoothstep(.15,.92,-reflectDir.x)*smoothstep(-.46,.45,reflectDir.y);float soft=(.4+.6*visibility)*(specular*sheen+window*(leather?.079:.028));col=((ambient+key)*albedo*(1.+grain)*trim+vec3(1.,.956,.87)*(soft+(leather?.18:.13)*fres+edgeLight))*occlusion;}
 if(mode==0&&sampleRoom==1){float sx=lightSide>0.?p.x:room.x-p.x;float a0=p.z-.45*sx,b0=p.y+.58*sx;float weight=smoothstep(.1,.6,sx)*(1.-smoothstep(2.2,5.0,sx))*clamp(light*.8+.29,0.,1.);float veil=.67*(noise(vec2(6.*a0,4.*b0))-.5)+.55*(noise(vec2(13.*a0,18.*b0))-.5)+.19*(noise(vec2(32.*a0,27.*b0))-.5);float fleck=(smoothstep(.016,.31,veil)-.23)*weight*occlusion*visibility;col+=vec3(.263,.239,.201)*fleck;}
 if(meta.z>.5&&guides==2){float along;float dist=aisle(p.xz,along);float mask=1.-smoothstep(-.032,.032,dist);col=mix(col,vec3(.74,.055,.035),mask*.62);float contour=1.-smoothstep(.003,.012,abs(dist));col=mix(col,vec3(1.,.29,.15),contour*.8);}
 colorOut=vec4(col,1.);infoOut=info(meta.x,meta.y,t);gl_FragDepth=dep(t);
}`

type GL = WebGL2RenderingContext
function program(gl: GL, fragment: string): WebGLProgram {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)
    if (!shader) throw new Error('无法创建 GPU 着色器')
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(`GPU 着色器编译失败: ${gl.getShaderInfoLog(shader)}`)
    return shader
  }
  const vs = compile(gl.VERTEX_SHADER, vertex),
    fs = compile(gl.FRAGMENT_SHADER, fragment)
  const p = gl.createProgram()
  if (!p) throw new Error('无法创建 GPU 程序')
  gl.attachShader(p, vs)
  gl.attachShader(p, fs)
  gl.linkProgram(p)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    throw new Error(`GPU 程序链接失败: ${gl.getProgramInfoLog(p)}`)
  return p
}
type Part = { q: number[]; piece: number }
class GpuInterior implements InteriorRenderer {
  readonly kind = 'gpu' as const
  private gl?: GL
  private bg?: WebGLProgram
  private obj?: WebGLProgram
  private present?: WebGLProgram
  private photo?: ImageData
  private photoTexture?: WebGLTexture
  private routeTexture?: WebGLTexture
  private shadowTexture?: WebGLTexture
  private framebuffer?: WebGLFramebuffer
  private targets: WebGLTexture[] = []
  private depthBuffer?: WebGLRenderbuffer
  private snapshot?: { info: InteriorFrame; pixels: Uint8Array }
  private request?: { spec: FrameSpec; revision: number; motion: boolean }
  private observer?: ResizeObserver
  private raf = 0
  private sequence = 0
  private stopped = false
  private visibility = () => this.invalidate()
  private lost = (event: Event) => {
    event.preventDefault()
    this.fail('GPU 上下文已丢失，请切换渲染方式')
    this.stop()
  }
  private canvas: HTMLCanvasElement
  private done: (f: InteriorFrame) => void
  private fail: (s: string) => void
  constructor(canvas: HTMLCanvasElement, done: (f: InteriorFrame) => void, fail: (s: string) => void) {
    this.canvas = canvas
    this.done = done
    this.fail = fail
  }
  get latest() {
    const f = this.snapshot?.info
    return f && { ...f, camera: { ...f.camera } }
  }
  get idle() {
    return !this.raf
  }
  async start() {
    if (this.stopped) throw new Error('渲染器已停止')
    if (this.gl) return
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
    })
    if (!gl) throw new Error('此设备不支持 WebGL2')
    this.gl = gl
    try {
      this.bg = program(gl, backdrop)
      this.obj = program(gl, objectShader)
      this.present = program(
        gl,
        `#version 300 es
        precision highp float;
        uniform sampler2D surface;
        out vec4 color;
        void main(){color=texelFetch(surface,ivec2(gl_FragCoord.xy),0);}`,
      )
      this.photoTexture = gl.createTexture() ?? undefined
      this.routeTexture = gl.createTexture() ?? undefined
      this.shadowTexture = gl.createTexture() ?? undefined
      if (!this.photoTexture || !this.routeTexture || !this.shadowTexture)
        throw new Error('无法创建照片纹理')
      gl.bindTexture(gl.TEXTURE_2D, this.photoTexture)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      this.uploadPhoto()
      this.canvas.addEventListener('webglcontextlost', this.lost)
      document.addEventListener('visibilitychange', this.visibility)
      this.observer = new ResizeObserver(() => this.invalidate())
      this.observer.observe(this.canvas)
      this.invalidate()
    } catch (e) {
      this.stop()
      throw e
    }
  }
  private uploadPhoto() {
    const gl = this.gl
    if (!gl || !this.photoTexture || !this.photo) return
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.photoTexture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      this.photo.width,
      this.photo.height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.photo.data,
    )
  }
  setPhoto(photo: ImageData) {
    if (this.stopped) return
    if (
      photo.width < 2 ||
      photo.height < 2 ||
      photo.width > 3072 ||
      photo.height > 3072 ||
      photo.width * photo.height > 3500000 ||
      photo.data.length !== photo.width * photo.height * 4
    )
      throw new Error('无效的照片尺寸')
    this.photo = new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height)
    this.uploadPhoto()
    this.invalidate()
  }
  show(spec: FrameSpec, revision: number, motion = false) {
    if (this.stopped) return
    if (!Number.isSafeInteger(revision)) throw new Error('无效的帧版本')
    this.request = { spec: structuredClone(spec), revision, motion }
    this.invalidate()
  }
  private invalidate() {
    if (this.raf || this.stopped || !this.gl || !this.photo || !this.request || document.hidden) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      try {
        this.draw()
      } catch (e) {
        this.fail(e instanceof Error ? e.message : String(e))
      }
    })
  }
  private setupTargets(w: number, h: number) {
    const gl = this.gl!
    if (this.framebuffer && this.canvas.width === w && this.canvas.height === h) return
    for (const t of this.targets) gl.deleteTexture(t)
    if (this.framebuffer) gl.deleteFramebuffer(this.framebuffer)
    if (this.depthBuffer) gl.deleteRenderbuffer(this.depthBuffer)
    this.canvas.width = w
    this.canvas.height = h
    const fb = gl.createFramebuffer(),
      db = gl.createRenderbuffer()
    if (!fb || !db) throw new Error('无法创建 GPU 帧缓冲')
    this.framebuffer = fb
    this.depthBuffer = db
    this.targets = []
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    for (let i = 0; i < 2; i++) {
      const t = gl.createTexture()
      if (!t) throw new Error('无法创建 GPU 帧纹理')
      this.targets.push(t)
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)
    }
    gl.bindRenderbuffer(gl.RENDERBUFFER, db)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, db)
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error('GPU 帧缓冲不可用')
  }
  private draw() {
    const gl = this.gl!,
      request = this.request!,
      bg = this.bg!,
      obj = this.obj!
    const cw = this.canvas.clientWidth,
      ch = this.canvas.clientHeight
    if (!cw || !ch || document.hidden) return
    const started = performance.now(),
      ratio = Math.min(
        request.motion ? Math.max(1, devicePixelRatio) : Math.max(1.5, devicePixelRatio),
        Math.sqrt((request.motion ? 1700000 : 3000000) / (cw * ch)),
        4096 / Math.max(cw, ch),
      )
    const w = Math.max(2, Math.round(cw * ratio)),
      h = Math.max(2, Math.round(ch * ratio))
    const spec = request.spec,
      c = frame(spec, w / h).camera
    const parts: Part[] = []
    for (const actor of spec.actors) {
      const packed = packAssembly(
        actor.model,
        c.mode === 'inspect' ? { x: 0, z: 0, yaw: spec.orbit.angle } : actor.pose,
        actor.owner,
        c.mode !== 'inspect' && actor.alert,
      )
      actor.model.pieces.forEach((_, piece) =>
        parts.push({ q: packed.slice(piece * 18, piece * 18 + 18), piece }),
      )
    }
    if (parts.length > 220 || parts.some((p) => p.piece > 255))
      throw new Error('当前摆放部件太多，请先移除一件家具')
    this.setupTargets(w, h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer!)
    gl.viewport(0, 0, w, h)
    gl.disable(gl.BLEND)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LESS)
    gl.depthMask(true)
    gl.clearDepth(1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const set = (p: WebGLProgram, name: string, values: number[]) => {
      const loc = gl.getUniformLocation(p, name)
      if (!loc) return
      if (values.length === 1) gl.uniform1f(loc, values[0])
      else if (values.length === 2) gl.uniform2fv(loc, values)
      else if (values.length === 3) gl.uniform3fv(loc, values)
      else gl.uniform4fv(loc, values)
    }
    const setInt = (p: WebGLProgram, name: string, value: number) =>
      gl.uniform1i(gl.getUniformLocation(p, name), value)
    if (
      spec.room.route.length > 512 ||
      spec.room.route.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.z))
    )
      throw new Error('无效的通道坐标')
    const route = new Float32Array(Math.max(1, spec.room.route.length) * 4)
    spec.room.route.forEach((p, i) => {
      route[i * 4] = p.x
      route[i * 4 + 1] = p.z
    })
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.routeTexture!)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      Math.max(1, spec.room.route.length),
      1,
      0,
      gl.RGBA,
      gl.FLOAT,
      route,
    )
    const room = [spec.room.w, spec.room.d, spec.room.clearance, 0]
    const mode = c.mode === 'plan' ? 1 : c.mode === 'inspect' ? 2 : 0
    const base = (p: WebGLProgram) => {
      gl.useProgram(p)
      set(p, 'resolution', [w, h])
      set(p, 'camera', [c.x, c.y, c.z, 0])
      set(p, 'lens', [c.u, c.v, c.f, c.aspect])
      setInt(p, 'mode', mode)
      set(p, 'axes', [Math.sin(c.yaw ?? 0), Math.cos(c.yaw ?? 0), c.tilt])
      set(p, 'room', room)
      setInt(p, 'routeData', 1)
      setInt(p, 'routeCount', spec.room.route.length)
      setInt(
        p,
        'guides',
        spec.guides && spec.room.route.length > 0 && mode !== 2 ? (spec.warn ? 2 : 1) : 0,
      )
    }
    base(bg)
    set(bg, 'source', [spec.source.x, spec.source.y, spec.source.z, spec.source.u])
    set(bg, 'sourceLens', [spec.source.f, spec.source.v, spec.source.aspect, spec.source.yaw ?? 0])
    setInt(bg, 'sampleRoom', Number(spec.sample))
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.photoTexture!)
    setInt(bg, 'photo', 0)
    const ground = parts.filter((p) => p.q[17] > 0)
    const shadowWidth = Math.max(1, ground.length),
      shadowData = new Float32Array(shadowWidth * 8)
    ground.forEach(({ q }, i) => {
      const cs = Math.cos(q[6]),
        sn = Math.sin(q[6]),
        ct = Math.cos(q[7]),
        st = Math.sin(q[7]),
        cr = Math.cos(q[8]),
        sr = Math.sin(q[8])
      const u = [cs * cr, sr, sn * cr],
        v = [-cs * sr * ct - sn * st, cr * ct, -sn * sr * ct + cs * st],
        w = [cs * sr * st - sn * ct, -cr * st, sn * sr * st + cs * ct]
      const axisLength = Math.hypot(u[0], u[2]),
        ax = axisLength > 1e-8 ? u[0] / axisLength : cs,
        az = axisLength > 1e-8 ? u[2] / axisLength : sn
      const extent = (x: number, y: number, z: number) =>
        q[3] * Math.abs(u[0] * x + u[1] * y + u[2] * z) +
        q[4] * Math.abs(v[0] * x + v[1] * y + v[2] * z) +
        q[5] * Math.abs(w[0] * x + w[1] * y + w[2] * z)
      shadowData.set([q[0], q[2], extent(ax, 0, az), extent(-az, 0, ax)], i * 4)
      shadowData.set(
        [
          ax,
          az,
          Math.max(0, q[1] - extent(0, 1, 0)),
          (spec.rightLight ? -1 : 1) * (q[11] === 3 ? 2 : 1),
        ],
        (shadowWidth + i) * 4,
      )
    })
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture!)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, shadowWidth, 2, 0, gl.RGBA, gl.FLOAT, shadowData)
    setInt(bg, 'shadowData', 2)
    setInt(bg, 'shadowCount', ground.length)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    base(obj)
    set(obj, 'lightSide', [spec.rightLight ? -1 : 1])
    setInt(obj, 'sampleRoom', Number(spec.sample))
    gl.enable(gl.SCISSOR_TEST)
    for (const part of parts) {
      const { q, piece } = part
      const [x, y, z, hx, hy, hz, yaw, tilt, roll, r, puff, form, finish, rgb, owner, alert, stitch] = q
      const cs = Math.cos(yaw),
        sn = Math.sin(yaw),
        ct = Math.cos(tilt),
        st = Math.sin(tilt),
        cr = Math.cos(roll),
        sr = Math.sin(roll)
      const u = [cs * cr, sr, sn * cr],
        v = [-cs * sr * ct - sn * st, cr * ct, -sn * sr * ct + cs * st],
        a = [cs * sr * st - sn * ct, -cr * st, sn * sr * st + cs * ct]
      const bounds = projectedBounds(c, w, h, [x, y, z], [hx, hy, hz], [u, v, a])
      if (!bounds) continue
      const nearest = parts
        .filter((other) => other !== part && other.q[11] !== 3)
        .map((other) => ({
          q: other.q,
          distance:
            Math.hypot(other.q[0] - x, other.q[1] - y, other.q[2] - z) -
            Math.hypot(other.q[3], other.q[4], other.q[5]),
        }))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 12)
      const boxes: number[] = [],
        halves: number[] = [],
        us: number[] = [],
        vs: number[] = [],
        ws: number[] = []
      for (const { q: n } of nearest) {
        const cs = Math.cos(n[6]),
          sn = Math.sin(n[6]),
          ct = Math.cos(n[7]),
          st = Math.sin(n[7]),
          cr = Math.cos(n[8]),
          sr = Math.sin(n[8])
        boxes.push(n[0], n[1], n[2], Math.min(n[9], n[3], n[4], n[5]))
        halves.push(n[3], n[4], n[5], 0)
        us.push(cs * cr, sr, sn * cr, 0)
        vs.push(-cs * sr * ct - sn * st, cr * ct, -sn * sr * ct + cs * st, 0)
        ws.push(cs * sr * st - sn * ct, -cr * st, sn * sr * st + cs * ct, 0)
      }
      setInt(obj, 'neighborCount', nearest.length)
      if (nearest.length) {
        gl.uniform4fv(gl.getUniformLocation(obj, 'neighborBox[0]'), boxes)
        gl.uniform4fv(gl.getUniformLocation(obj, 'neighborHalf[0]'), halves)
        gl.uniform4fv(gl.getUniformLocation(obj, 'neighborU[0]'), us)
        gl.uniform4fv(gl.getUniformLocation(obj, 'neighborV[0]'), vs)
        gl.uniform4fv(gl.getUniformLocation(obj, 'neighborW[0]'), ws)
      }
      gl.scissor(...bounds)
      set(obj, 'pos', [x, y, z])
      set(obj, 'halfSize', [hx, hy, hz])
      set(obj, 'axisU', u)
      set(obj, 'axisV', v)
      set(obj, 'axisW', a)
      set(obj, 'albedo', [((rgb >> 16) & 255) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255])
      set(obj, 'shape', [Math.min(r, hx, hy, hz), puff, form, finish])
      set(obj, 'meta', [owner, piece, alert, stitch])
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    gl.disable(gl.SCISSOR_TEST)
    gl.readBuffer(gl.COLOR_ATTACHMENT1)
    const pixels = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    // A split READ/DRAW blit can leave the resized Metal drawing buffer black
    // even though the MRT colour and hit attachments are both correct.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.disable(gl.DEPTH_TEST)
    gl.useProgram(this.present!)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.targets[0])
    setInt(this.present!, 'surface', 3)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindTexture(gl.TEXTURE_2D, null)
    const info: InteriorFrame = {
      id: ++this.sequence,
      revision: request.revision,
      camera: c,
      width: w,
      height: h,
      ms: performance.now() - started,
      motion: request.motion,
      workers: 0,
      parts: parts.length,
    }
    this.snapshot = { info, pixels }
    this.done({ ...info, camera: { ...c } })
  }
  hit(p: XY): InteriorHit | undefined {
    const s = this.snapshot
    if (
      !s ||
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      p.x < 0 ||
      p.x >= 1 ||
      p.y < 0 ||
      p.y >= 1
    )
      return
    const i =
        ((s.info.height - 1 - Math.floor(p.y * s.info.height)) * s.info.width +
          Math.floor(p.x * s.info.width)) *
        4,
      owner = s.pixels[i]
    if (!owner) return
    return {
      frameId: s.info.id,
      revision: s.info.revision,
      owner,
      piece: s.pixels[i + 1],
      depth: ((s.pixels[i + 2] * 256 + s.pixels[i + 3]) * 64) / 65535,
    }
  }
  readDepth() {
    const s = this.snapshot
    if (!s) return
    const { width: w, height: h } = s.info,
      depth = new Float32Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = ((h - 1 - y) * w + x) * 4
        depth[y * w + x] = ((s.pixels[i + 2] * 256 + s.pixels[i + 3]) * 64) / 65535
      }
    return { width: w, height: h, depth }
  }
  stop() {
    if (this.stopped) return
    this.stopped = true
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.observer?.disconnect()
    document.removeEventListener('visibilitychange', this.visibility)
    this.canvas.removeEventListener('webglcontextlost', this.lost)
    const gl = this.gl
    if (gl) {
      for (const t of this.targets) gl.deleteTexture(t)
      if (this.photoTexture) gl.deleteTexture(this.photoTexture)
      if (this.routeTexture) gl.deleteTexture(this.routeTexture)
      if (this.shadowTexture) gl.deleteTexture(this.shadowTexture)
      if (this.framebuffer) gl.deleteFramebuffer(this.framebuffer)
      if (this.depthBuffer) gl.deleteRenderbuffer(this.depthBuffer)
      if (this.bg) gl.deleteProgram(this.bg)
      if (this.obj) gl.deleteProgram(this.obj)
      if (this.present) gl.deleteProgram(this.present)
    }
    this.snapshot = undefined
  }
}
function projectedBounds(
  c: Camera,
  w: number,
  h: number,
  pos: number[],
  half: number[],
  axes: number[][],
): [number, number, number, number] | undefined {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity
  for (let i = 0; i < 8; i++) {
    const p = [...pos]
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) p[k] += axes[j][k] * half[j] * (i & (1 << j) ? 1 : -1)
    if (c.mode !== 'plan') {
      const dx = p[0] - c.x,
        dz = p[2] - c.z,
        dy = p[1] - c.y
      const forward =
        (dz * Math.cos(c.yaw ?? 0) - dx * Math.sin(c.yaw ?? 0)) * Math.cos(c.tilt) -
        dy * Math.sin(c.tilt)
      if (forward < 0.001) return [0, 0, w, h]
    }
    const q = project(c, { x: p[0], y: p[1], z: p[2] })
    x0 = Math.min(x0, q.x * w)
    x1 = Math.max(x1, q.x * w)
    y0 = Math.min(y0, (1 - q.y) * h)
    y1 = Math.max(y1, (1 - q.y) * h)
  }
  const left = Math.max(0, Math.floor(x0) - 2),
    bottom = Math.max(0, Math.floor(y0) - 2),
    right = Math.min(w, Math.ceil(x1) + 2),
    top = Math.min(h, Math.ceil(y1) + 2)
  return right > left && top > bottom ? [left, bottom, right - left, top - bottom] : undefined
}
export const createGpuInterior: InteriorFactory = (canvas, done, fail) =>
  new GpuInterior(canvas, done, fail)
