import * as THREE from 'three'
import type { Viewport } from './viewports'
import { lensScatter } from './lens-scatter'
import { lightMeter } from './light-meter'
import { realCameraShader } from './real-camera'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import type { LensExtension } from '../plugins/types'

/** Phone resolve applies the full gain itself. Film finishes apply partial
 * EV before AgX, which already accounts for the renderer's base exposure. */
export function lensLevels(optics: Pick<LensExtension, 'mode' | 'finish'>, ev: number, base: number) {
  const optical = optics.mode !== 0
  return {
    optical,
    ...(optics.finish === 'glamour' ? { studio: true } : {}),
    gain: optical && !optics.finish ? base * 2 ** ev : base,
    exposureFactor: optical && optics.finish ? 2 ** (ev * 0.54) : 1,
  }
}

/** A single optical resolve. Keep the working surface and type in focus, and
 * gather defocused light only behind it. Depth gates defocus. Highlight
 * scatter is deliberately allowed to cross a foreground silhouette. */
export function createRoomLens(
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  wake: () => void,
) {
  if (!renderer.extensions.has('EXT_color_buffer_float')) return
  const gl = renderer.getContext() as WebGL2RenderingContext
  const samples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
    samples: Math.min(4, samples?.[0] ?? 0),
  })
  target.texture.userData.formaPainted = true
  const scatter = lensScatter(renderer, target.texture)
  const meter = lightMeter(renderer, target.texture, wake)
  const mode = { value: 1 },
    gain = { value: 1 },
    distortion = { value: 0.005 },
    finish = { value: 0 },
    exposureFactor = { value: 1 }
  const size = new THREE.Vector2()
  const frustum = new THREE.Vector2(),
    air = new THREE.Vector2()
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      cameraMode: mode,
      deepFocus: { value: false },
      modelLight: { value: false },
      gain,
      distortion,
      finish,
      exposureFactor,
      frustum: { value: frustum },
      air: { value: air },
      beauty: { value: target.texture },
      scattered: { value: scatter.texture },
      zBuffer: { value: target.depthTexture },
      size: { value: size },
      clip: { value: new THREE.Vector2(camera.near, camera.far) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main(){
        vUv=uv;
        gl_Position=vec4(position.xy,0.,1.);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D beauty;
      uniform sampler2D zBuffer;
      uniform vec2 size;
      uniform float distortion;
      uniform float finish, exposureFactor;
      uniform bool deepFocus, modelLight;
      uniform vec2 clip,frustum,air;
      ${realCameraShader}
      float depthAt(vec2 p) {
        float d=texture2D(zBuffer,p).x;
        return clip.x*clip.y/(clip.y-d*(clip.y-clip.x));
      }
      vec3 atEye(vec2 coord,float z){
        return vec3((coord*2.-1.)*frustum*z,-z);
      }
      // Short-range occlusion for the movable pieces, which must not leave
      // shadows in the bake after they have been moved to another surface.
      float proximity(vec2 uv,vec3 p,vec3 n) {
        vec2 reach=.027/(frustum*-p.z);
        float sum=0.;
        vec2 dir=vec2(.9563,.2924);
        for(int i=0;i<8;i++) {
          float radius=.22+.78*fract(float(i)*.61803);
          vec2 at=uv+dir*radius*reach;
          vec3 d=atEye(at,depthAt(at))-p;
          float distance=length(d);
          float projection=max(0.,dot(n,d)/max(.0001,distance)-.12);
          sum+=projection*(1.-smoothstep(.032,.165,distance));
          dir=mat2(.70711,.70711,-.70711,.70711)*dir;
        }
        return 1.-min(.45,.202*sum);
      }
      // Integrate two concentric ranges against the depth already available
      // to the lens. The shortest tangent rejects depth jumps at silhouettes.
      float studioContact(vec2 uv, vec3 p) {
        vec2 dx=vec2(1./size.x,0.),dy=vec2(0.,1./size.y);
        vec3 l=p-atEye(uv-dx,depthAt(uv-dx)),r=atEye(uv+dx,depthAt(uv+dx))-p;
        vec3 b=p-atEye(uv-dy,depthAt(uv-dy)),t=atEye(uv+dy,depthAt(uv+dy))-p;
        vec3 n=normalize(cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t));
        float reach=clamp(-p.z*.05,.006,.14);
        float sum=0.;
        vec2 axis=vec2(.925,.38);
        for(int i=0;i<12;i++){
          float scale=(float(i)+1.)/12.;
          vec2 s=uv+axis*reach*(.05+.95*scale*scale)/(-2.*frustum*p.z);
          vec3 other=atEye(s,depthAt(s))-p;
          float d=length(other);
          sum+=max(0.,dot(n,other)/max(.00005,d)-.105)*(1.-smoothstep(reach*.42,reach*1.45,d));
          axis=mat2(-.73737,.67549,-.67549,-.73737)*axis;
        }
        return 1.-min(.59,sum*.18);
      }
      void main(){
        vec2 q=vUv*2.-1.;
        float r2=dot(q,q)*.5;
        vec2 uv=vUv+q*(cameraMode>0. ? distortion*.5*(r2-1.) : 0.);
        vec4 sampleColor=texture2D(beauty,uv);
        // Negative alpha is reserved for opaque, display-referred ink in the
        // floating-point color target. Its shadows and exposure are already painted.
        if(sampleColor.a<-.25){
          gl_FragColor=vec4(sampleColor.rgb,1.);
          #include <colorspace_fragment>
          return;
        }
        vec3 light=sampleColor.rgb;
        float depth=depthAt(uv);
        vec3 p=atEye(uv,depth);
        if(modelLight && depth<min(6.,clip.y*.995)){
          light*=studioContact(uv,p);
        } else if(depth<5.5 && (!deepFocus || cameraMode>0.)){
          // A warped pair of adjacent fragments can straddle the same
          // depth texel. Differentiate in source pixels, not in screen quads.
          vec2 ux=uv+vec2(1./size.x,0.);
          vec2 uy=uv+vec2(0.,1./size.y);
          vec3 vx=atEye(ux,depthAt(ux))-p;
          vec3 vy=atEye(uy,depthAt(uy))-p;
          light*=proximity(uv,p,normalize(cross(vx,vy)));
        }
        float coc=.41*smoothstep(4.7,9.6,depth)+.59*smoothstep(7.2,15.7,depth);
        if(finish<.5 && !deepFocus && coc>.002){
          float radius=coc*clamp(size.x*.0019,1.25,4.3);
          vec2 delta=vec2(radius,0.);
          vec3 sum=light;
          float total=1.;
          for(int i=0;i<12;i++){
            vec2 at=uv+(delta/size)*sqrt((float(i)+.5)/12.);
            float weight=smoothstep(4.4,7.0,depthAt(at));
            sum+=texture2D(beauty,at).rgb*weight;
            total+=weight;
            delta=mat2(-.73737,.67549,-.67549,-.73737)*delta;
          }
          light=sum/total;
        }
        // Suspended mist is anchored at the working depth, not painted
        // onto text, the user's camera, or the distant courtyard.
        if(air.y>.001){
          float cloud=1.-smoothstep(.05,1.,length((q+vec2(0.,.32))*vec2(1.1,2.4)));
          light=mix(light,vec3(.42,.47,.46),air.y*cloud*smoothstep(1.65,2.8,depth)*.66);
        }
        if(finish>.5){
          // Keep the landscape in focus. A blade crossing the front element
          // softens only within arm's reach, proportionally to the sensor size.
          if(deepFocus && depth<1.6 && finish<2.5){
            float radius=(1.-smoothstep(.25,1.6,depth))*clamp(size.x*.0031,1.25,5.4);
            vec2 turn=vec2(radius,0.);
            vec3 gather=light;
            for(int i=0;i<12;i++){
              gather+=texture2D(beauty,uv+turn/size*sqrt((float(i)+.5)/12.)).rgb;
              turn=mat2(-.73737,.67549,-.67549,-.73737)*turn;
            }
            light=gather/13.;
          }
          // Scatter is gathered in scene-linear light,
          // before the renderer's existing AgX and output color-space resolve.
          float level=clamp(log2(min(size.x,size.y)/720.),-.55,1.5);
          vec3 halo=textureLod(scattered,uv,level+1.2).rgb;
          halo+=textureLod(scattered,uv,level+3.2).rgb*.45;
          float scatterAmount=finish<1.5 ? .075 : (finish<2.5 ? .055 : .025);
          light=(light+halo*vec3(1.,.98,.94)*scatterAmount)*exposureFactor;
          if(finish>3.5) light+=halo*vec3(.061,.026,.018)*exposureFactor;
          gl_FragColor=vec4(light,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          float y=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));

          vec3 code=gl_FragColor.rgb;
          if(finish>3.5){
            // Warm highlights, deep plum shadows and a soft shoulder. Work
            // in display space so the falloff survives the exposure meter.
            vec3 curve=code+(code-.42)*(.26-.36*abs(code-.5));
            vec3 shade=mix(vec3(.018,.004,.018),vec3(.042,.015,-.008),smoothstep(.08,.77,y));
            vec3 portrait=mix(vec3(y),curve,.88)+shade*(1.-smoothstep(.79,1.,y));
            gl_FragColor.rgb=clamp(portrait*(1.-.27*smoothstep(.035,.94,r2)),0.,1.);
            return;
          }
          vec3 contrast=code+(code-.43)*(.94-abs(code-.5)*1.62);
          gl_FragColor.rgb=mix(code,contrast,finish<1.5 ? .47 : (finish<2.5 ? .32 : .13));
          float cool=1.-smoothstep(.03,.38,y);
          gl_FragColor.rgb+=vec3(-.003,.009,.015)*cool;
          y=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));
          // A soft chroma shoulder keeps sunlit straw and cyan fill distinct
          // without pushing the most saturated pigments out of gamut.
          vec3 rgb=max(gl_FragColor.rgb,vec3(0.));
          float peak=max(rgb.r,max(rgb.g,rgb.b));
          float range=peak-min(rgb.r,min(rgb.g,rgb.b));
          float chroma=range/max(peak,.001);
          // Preserve a little extra chroma in high-luminance sunlit straw.
          float warmRim=smoothstep(.14,.46,(rgb.r-rgb.b)/max(peak,.001))*smoothstep(.42,.74,y);
          float response=finish<1.5 ? (.225+.057*smoothstep(.27,.65,y)+.075*warmRim)*(1.-exp(-8.31*chroma)) :
            (finish<2.5 ? .267*(1.-exp(-7.5*chroma)) : .91*chroma);
          float scale=response*y/max(.0005,range-response*(peak-y));
          gl_FragColor.rgb=mix(vec3(y),rgb,scale);
          float vignette=finish<1.5 ? .055 : (finish<2.5 ? .04 : .018);
          gl_FragColor.rgb*=1.-vignette*smoothstep(.15,1.,r2);
          float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
          float grainAmount=finish<1.5 ? .004 : (finish<2.5 ? .008 : .0015);
          gl_FragColor.rgb=clamp(gl_FragColor.rgb+grain*grainAmount,0.,1.);
          return;
        }
        if(cameraMode>0.){
          gl_FragColor=vec4(resolvePhone(uv,q,r2,light),1.);
          return;
        }
        gl_FragColor=vec4(light,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        if(modelLight){
          vec3 code=gl_FragColor.rgb;
          gl_FragColor.rgb=clamp((code+(code-.44)*.115)*(1.-.19*smoothstep(.12,1.,r2)),0.,1.);
        }
      }
    `,
  })
  const quad = new FullScreenQuad(material)
  const levels = () => lensLevels(meter.optics, meter.exposure.ev, renderer.toneMappingExposure)
  let compact = false
  return {
    atmosphere(sun: number, mist: number) {
      air.set(sun, mist)
    },
    meter,
    levels,
    deepFocus(value: boolean, software = false) {
      compact = value && software
      material.uniforms.deepFocus.value = value
    },
    render(scene: THREE.Scene, now: number, full: boolean, pane?: Viewport, submit?: () => void) {
      if (full) {
        material.uniforms.modelLight.value = !!scene.environment?.userData.studioLight
        material.uniforms.clip.value.set(camera.near, camera.far)
        frustum.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5])
        if (pane) {
          const ratio = renderer.getPixelRatio()
          size.set(
            Math.max(1, Math.round(pane.bufferWidth * ratio)),
            Math.max(1, Math.round(pane.bufferHeight * ratio)),
          )
        } else renderer.getDrawingBufferSize(size)
        // Bound the shaded pixels on a software rasterizer. The output and
        // interaction coordinates continue to use the full-size canvas.
        if (compact && size.x * size.y > 235000)
          size.multiplyScalar(Math.sqrt(235000 / (size.x * size.y))).ceil()
        target.setSize(size.x, size.y)
        renderer.setRenderTarget(target)
        try {
          if (submit) submit()
          else renderer.render(scene, camera)
        } finally {
          renderer.setRenderTarget(null)
        }
      }
      const { exposure, optics } = meter
      const key = [
        ...camera.matrixWorld.elements,
        frustum.x,
        frustum.y,
        Math.round(air.x * 8),
        Math.round(air.y * 8),
        renderer.toneMappingExposure,
      ].join(',')
      const scattered = scatter.update(size, full, optics.mode !== 0)
      const measured = meter.sample(key)
      exposure.advance(now)
      mode.value = optics.mode
      distortion.value = optics.barrel
      finish.value =
        optics.finish === 'cinema'
          ? 1
          : optics.finish === 'film'
            ? 2
            : optics.finish === 'natural'
              ? 3
              : optics.finish === 'glamour'
                ? 4
                : 0
      const applied = levels()
      exposureFactor.value = applied.exposureFactor
      gain.value = applied.gain
      quad.render(renderer)
      return { measured, scattered, moving: exposure.moving }
    },
    dispose() {
      scatter.dispose()
      meter.dispose()
      quad.dispose()
      material.dispose()
      target.dispose()
    },
  }
}
