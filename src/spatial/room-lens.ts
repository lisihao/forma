import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

/** A single optical resolve. Keep the working surface and type in focus, and
 * gather defocused light only behind it. The depth is from this actual camera,
 * so a near window bar never bleeds into the more distant courtyard. */
export function createRoomLens(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
  if (!renderer.extensions.has('EXT_color_buffer_float')) return
  const gl = renderer.getContext() as WebGL2RenderingContext
  const samples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
    samples: Math.min(4, samples?.[0] ?? 0),
  })
  const size = new THREE.Vector2()
  const frustum = new THREE.Vector2(),
    air = new THREE.Vector2()
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      frustum: { value: frustum },
      air: { value: air },
      beauty: { value: target.texture },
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
      uniform vec2 clip,frustum,air;
      float depthAt(vec2 p) {
        float d=texture2D(zBuffer,p).x;
        return clip.x*clip.y/(clip.y-d*(clip.y-clip.x));
      }
      vec3 atEye(vec2 coord,float z){
        return vec3((coord*2.-1.)*frustum*z,-z);
      }
      // Short-range occlusion for the movable pieces, which must not leave
      // shadows in the bake after they have been moved to another surface.
      float proximity(vec3 p,vec3 n) {
        vec2 reach=.027/(frustum*-p.z);
        float sum=0.;
        vec2 dir=vec2(.9563,.2924);
        for(int i=0;i<8;i++) {
          float radius=.22+.78*fract(float(i)*.61803);
          vec2 at=vUv+dir*radius*reach;
          vec3 d=atEye(at,depthAt(at))-p;
          float distance=length(d);
          float projection=max(0.,dot(n,d)/max(.0001,distance)-.12);
          sum+=projection*(1.-smoothstep(.032,.165,distance));
          dir=mat2(.70711,.70711,-.70711,.70711)*dir;
        }
        return 1.-min(.45,.202*sum);
      }
      void main(){
        vec3 light=texture2D(beauty,vUv).rgb;
        float depth=depthAt(vUv);
        vec3 p=atEye(vUv,depth);
        vec3 normal=normalize(cross(dFdx(p),dFdy(p)));
        if(depth<5.5) light*=proximity(p,normal);
        float coc=.41*smoothstep(4.7,9.6,depth)+.59*smoothstep(7.2,15.7,depth);
        if(coc>.002){
          float radius=coc*clamp(size.x*.0019,1.25,4.3);
          vec2 delta=vec2(radius,0.);
          vec3 sum=light;
          float total=1.;
          for(int i=0;i<12;i++){
            vec2 at=vUv+(delta/size)*sqrt((float(i)+.5)/12.);
            float weight=smoothstep(4.4,7.0,depthAt(at));
            sum+=texture2D(beauty,at).rgb*weight;
            total+=weight;
            delta=mat2(-.73737,.67549,-.67549,-.73737)*delta;
          }
          light=sum/total;
        }
        // Gentle optical falloff. The sensor grain never changes with time.
        vec2 q=vUv*2.-1.;
        // Suspended mist is anchored at the working depth, not painted
        // onto text, the user's camera, or the distant courtyard.
        if(air.y>.001){
          float cloud=1.-smoothstep(.05,1.,length((q+vec2(0.,.32))*vec2(1.1,2.4)));
          light=mix(light,vec3(.42,.47,.46),air.y*cloud*smoothstep(1.65,2.8,depth)*.66);
        }
        float edge=dot(q,q);
        light*=1.045/(1.+.103*edge*edge);
        // A cooler sky bounce in the shadows and warm, high sun on the desk.
        float luma=dot(light,vec3(.2126,.7152,.0722));
        light*=mix(mix(vec3(.87,.97,1.07),vec3(.96,1.,1.06),air.x),vec3(1.05,1.02,.99),smoothstep(.01,.52,luma));
        gl_FragColor=vec4(light,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        gl_FragColor.rgb+=(grain-.5)*.009;
      }
    `,
  })
  const quad = new FullScreenQuad(material)
  return {
    atmosphere(sun: number, mist: number) {
      air.set(sun, mist)
    },
    render(scene: THREE.Scene) {
      frustum.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5])
      renderer.getDrawingBufferSize(size)
      target.setSize(size.x, size.y)
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)
      renderer.setRenderTarget(null)
      quad.render(renderer)
    },
    dispose() {
      quad.dispose()
      material.dispose()
      target.dispose()
    },
  }
}
