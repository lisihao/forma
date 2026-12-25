/** Scene-independent, display-referred resolve. No history buffer, noise
 * animation or light-source coordinates. Both radii use drawing-buffer pixels.
 * The rational fit follows a phone-like response at -2, 0 and +2 stops from
 * 18% grey (about .18, .49 and .84 in display code). See docs/habitat/phase3.md. */
export const realCameraShader = /* glsl */ `
  uniform float cameraMode, gain;
  uniform sampler2D scattered;
  const vec3 Y=vec3(.2126,.7152,.0722);
  vec3 resolvePhone(vec2 uv,vec2 axis,float r2,vec3 light){
    float cinema=step(1.5,cameraMode);
    vec2 dx=vec2(1./size.x,0.);
    vec2 dy=vec2(0.,1./size.y);
    // A tiny radial lateral shift at the outer image circle only.
    vec2 ca=axis*inversesqrt(max(.01,2.*r2))*r2*.2/size;
    vec3 raw=texture2D(beauty,uv).rgb;
    light.rb+=vec2(texture2D(beauty,uv+ca).r,texture2D(beauty,uv-ca).b)-raw.rb;
    vec3 nearMean=.25*(texture2D(beauty,uv+dx).rgb+texture2D(beauty,uv-dx).rgb
                     +texture2D(beauty,uv+dy).rgb+texture2D(beauty,uv-dy).rgb);
    // Only the detail signal, with a luminance-relative bound at silhouettes.
    float y=dot(raw,Y);
    float detail=clamp(dot(raw-nearMean,Y),-.16*y,.16*y);
    light*=1.+mix(.39,.18,cinema)*detail/max(y,.012);
    // Real defocus cannot cross the frame. Lens scatter can. The low
    // frequency veil is intentionally much weaker than the inner shoulder.
    float level=clamp(log2(min(size.x,size.y)/720.),-.55,1.5);
    vec4 inner=textureLod(scattered,uv,level+.92);
    vec4 outer=textureLod(scattered,uv,level+3.47);
    vec3 halo=inner.rgb+outer.rgb*.77;
    float localY=(.60*y+.28*inner.a+.12*outer.a)*gain;
    float lift=.62*(1.-smoothstep(.01,.23,localY))*smoothstep(.001,.028,localY);
    light+=halo*vec3(1.,.972,.935)*mix(.14,.16,cinema);
    light=max(vec3(0.),light)*gain*exp2(lift-.28*r2);
    float luma=dot(light,Y);
    float shade=1.-smoothstep(.008,.082,luma);
    light=mix(vec3(luma),light,mix(.805,.84,cinema)-.245*shade);
    light*=mix(vec3(1.029,1.,.98),vec3(.73,1.04,1.35),shade);
    // Shoulder in scene-linear exposure. Preserve the deepest occlusion.
    vec3 x=light*(1.+light*(.48+light*.24));
    vec3 code=x/(x+.207);
    code=sqrt(code*code+vec3(.00066,.00090,.00115)*(1.-code));
    float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    return code+grain*mix(.004,.011,shade);
  }
`
