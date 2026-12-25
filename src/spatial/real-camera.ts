/** Scene-independent, display-referred resolve. No history buffer, noise
 * animation or light-source coordinates. Both radii use drawing-buffer pixels.
 * The rational fit follows a phone-like response at -2, 0 and +2 stops from
 * 18% grey (about .18, .49 and .84 in display code). See docs/habitat/phase3.md. */
export const realCameraShader = /* glsl */ `
  uniform float cameraMode, gain;
  const vec3 Y=vec3(.2126,.7152,.0722);
  vec3 brightPart(vec3 sampleLight){
    float y=dot(sampleLight,Y);
    return sampleLight*smoothstep(.29,1.48,y)*min(1.,2.7/max(y,.0001));
  }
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
    vec3 halo=vec3(0.);
    float base=0.;
    float radius=clamp(min(size.x,size.y)*.011,4.,13.);
    vec2 axisTap=vec2(.92388,.38268);
    // Inner and outer interleaved rings. Gather linear light before the
    // shoulder compresses the brightest edges. Share these taps with LTM.
    bool narrow=size.x<size.y;
    mat2 turn=narrow?mat2(.707107,.707107,-.707107,.707107):mat2(.866025,.5,-.5,.866025);
    for(int i=0;i<12;i++){
      if(narrow && i==8) break;
      bool inner=(i%2)==0;
      vec2 offset=axisTap*radius*(inner?.39:1.28)/size;
      vec3 a=texture2D(beauty,uv+offset).rgb;
      halo+=brightPart(a)*(inner?.112:.05467);
      base+=min(1.,dot(a,Y));
      axisTap=turn*axisTap;
    }
    if(narrow){base*=1.5;halo*=1.5;}
    float localY=(.6*y+.4*base/12.)*gain;
    float lift=.62*(1.-smoothstep(.01,.23,localY))*smoothstep(.001,.028,localY);
    light+=halo*vec3(1.,.972,.935)*mix(.078,.091,cinema);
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
    return code+grain*mix(.002,.011,shade);
  }
`
