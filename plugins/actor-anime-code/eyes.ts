// All distances are in the head's rest frame (centimetres). No raster face,
// UV seams, eye cards or floating geometry, even in profile.
export const portraitGLSL = /* glsl */ `
uniform vec3 iris;
uniform vec4 brow; // inner up, down, wide, squint
uniform vec4 lips; // jaw, smile, blink, concern
uniform vec2 gaze;
uniform vec2 cameraGlint;
uniform float profile;

float aa(float d) {
  float width = max(.008, fwidth(d)*.55);
  return 1.-smoothstep(-width, width, d);
}
float spot(vec2 p, vec2 r) { return aa(length(p/r)-1.); }
float glow(vec2 p, vec2 r) { vec2 q=p/r; return exp(-dot(q,q)); }
float stroke(float y, float halfWidth) { return aa(abs(y)-halfWidth); }
float segment(float x,float a,float b) { return aa(a-x)*aa(x-b); }
float sweep(float x,float a,float b) {
  float t = clamp((x-a)/(b-a),0.,1.);
  return sqrt(max(0., 4.*t*(1.-t)));
}
vec3 cornea(vec3 white, vec2 p, float side, float lid) {
  vec2 q = (p - vec2(3.91+side*gaze.x, .062+gaze.y))/vec2(1.73,1.83);
  float r=length(q);
  float phi = atan(q.x, q.y+.01);
  vec3 deep=vec3(.084,.064,.18) + iris*.095;
  vec3 water = mix(iris, vec3(.57,1.,1.),.31);
  water = mix(water,vec3(1.,.83,.36),max(0.,iris.r-iris.b)*.84);
  vec3 col = mix(deep,iris*.89,1.-smoothstep(-.38,.57,q.y));
  col=mix(col,water, .88*glow(q-vec2(0.,-.59),vec2(.94,.38)));
  float halo=abs(length((q-vec2(0.,-.03))*vec2(1.,.89))-.69);
  col+=glow(vec2(halo,q.y+.54),vec2(.074,.45))*.23*water;
  float rays=sin(34.*phi+.7*sin(27.*phi))*.5+.5;
  col+=water*.19*rays*glow(vec2(r-.69,q.y+.62),vec2(.18,.44))*(1.-smoothstep(.035,.15,fwidth(r)));
  col=mix(col,deep,smoothstep(.8,.994,r));
  // A soft inner ring around the pupil and the reflected lower waterline.
  float pupil=length((q-vec2(0.,.08))*vec2(1.14,.90));
  col=mix(col,deep*.82,aa(pupil-.446));
  col+=iris*.32*glow(q-vec2(0.,-.2),vec2(.18,.13));
  col=mix(col,vec3(.98,.98,1.),.27*stroke(r-.74,.023)*segment(-q.y,.48,.83));
  vec3 eye=mix(white,col,aa(r-1.));
  eye=mix(eye,deep,.34*(1.-smoothstep(.06,.66,lid)));
  // Both eyes share the same light, while the iris follows the object independently.
  vec2 l=q*vec2(side,1.)-cameraGlint;
  eye+=vec3(.32,.31,.42)*glow(l-vec2(-.39,.36),vec2(.35,.25));
  eye=mix(eye,vec3(1.),spot(l-vec2(-.44,.3),vec2(.163,.148)));
  eye=mix(eye,vec3(1.),spot(l-vec2(-.215,.411),vec2(.052,.049)));
  eye=mix(eye,vec3(.97,1.,1.),spot(l-vec2(.513,-.257),vec2(.083,.092)));
  eye+=vec3(.7,.71,.55)*spot(l-vec2(-.25,-.56),vec2(.033,.048));
  vec2 spark=abs(l-vec2(.367,-.514));
  float star=aa(spark.x*1.7+spark.y+36.*spark.x*spark.y-.112);
  eye=mix(eye,vec3(1.,.988,.83),.94*star);
  eye+=iris*.18*glow(q-vec2(0.,.12),vec2(.83,.116));
  eye+=vec3(.43,.51,.62)*glow(q-vec2(.32,-.51),vec2(.08,.075));
  return eye;
}

vec3 makeup(vec3 skin, vec2 p, float side) {
  vec3 liner=vec3(.16,.085,.151);
  vec2 blush=p-vec2(5.04,-2.14);
  skin=mix(skin,vec3(1.,.473,.55),.33*glow(blush,vec2(2.96,1.26)));
  skin=mix(skin,vec3(1.,.61,.67),.21*glow(p-vec2(4.27,.0),vec2(3.44,2.46)));
  float marks=abs(fract((blush.x-.31*blush.y)*2.91)-.5);
  skin=mix(skin,vec3(.88,.31,.42),.32*aa(marks-.083)*glow(blush,vec2(1.18,.27)));
  skin+=.093*glow(blush-vec2(.56,.12),vec2(.51,.16));
  skin=mix(skin,vec3(1.,.98,.94),.78*spot(blush-vec2(.49,.21),vec2(.126,.043)));
  if(side>0.) skin=mix(skin,vec3(.33,.157,.163),.77*spot(p-vec2(6.49,-1.655),vec2(.061,.059)));
  float x=(p.x-4.16)/2.71;
  float dome=pow(max(0.,1.-x*x),.64);
  float open=1.-lips.z;
  float slant=.126*x-.068+.21*brow.y*x-.358*brow.x*x;
  float base=slant-(1.26-.39*brow.w+.17*brow.z)*dome*(1.-.16*x);
  float top=slant+(1.4+.41*brow.z-.18*brow.w)*dome*(1.+.18*x);
  float y=mix(base+.13*dome,top,open);
  float interval=segment(x,-1.,1.);
  vec3 white=mix(vec3(1.,.995,.99),vec3(.86,.80,.89),smoothstep(.54,1.,abs(x))*.7);
  vec3 eye=cornea(white,p,side,y-p.y);
  float inside=aa(p.y-y)*aa(base-p.y)*interval*smoothstep(.03,.18,open);
  skin=mix(skin,eye,inside);
  float outer=smoothstep(-1.,.95,x);
  // Tapered upper liner and wing. The lower line breaks just below the iris.
  float thick=(.12+.16*outer)*pow(dome,.57)+.078*outer;
  float upper=stroke(p.y-y-thick*.24,thick*.83)*interval;
  float corner=aa(p.y-slant-.77+.93*(x-.94)) * aa(slant+.105+1.87*(x-.98)-p.y)
    * smoothstep(.883,.97,x)*aa(x-1.157);
  float tip=clamp((x-.81)/.464,0.,1.);
  float wingY=slant+.53+.42*tip*tip;
  float wing=stroke(p.y-wingY,.37*(1.-tip))*smoothstep(.83,.946,x)*aa(x-1.274)*open;
  float flare=stroke(p.y-slant-.32-.56*(x-1.),.249*(1.-smoothstep(.94,1.205,x)))*smoothstep(.867,.983,x)*aa(x-1.21);
  float flick=stroke(p.y-slant-.74-2.82*(x-.897),.086*(1.-smoothstep(.86,1.057,x)))*segment(x,.86,1.052);
  float second=stroke(p.y-slant-.64-2.65*(x-.948),.091*(1.-smoothstep(.94,1.105,x)))*segment(x,.92,1.105);
  float lower=stroke(p.y-base,.038+.046*outer)*interval*(.22+.73*smoothstep(.15,.79,x));
  skin=mix(skin,vec3(.54,.25,.29),lower);
  skin=mix(skin,liner,max(upper,max(wing,max(corner,max(flare,max(flick,second)))*open)));
  float crease=stroke(p.y-top-.62+.19*x,.046*sweep(x,-.73,.84))*segment(x,-.73,.84);
  skin=mix(skin,vec3(.68,.30,.38),crease*.79*open);
  for (int i=0;i<3;i++) {
    float u=.71+.103*float(i);
    skin=mix(skin,liner,.76*open*stroke(p.y-base+.08-(x-u)*1.5,.037)*segment(x,u-.015,u+.07));
  }
  // A high inside corner for concern and a small outside lift for focus.
  float b=(p.x-4.17)/2.94;
  float arch=3.22-.52*b*b+.024*b+(.27-.88*b)*brow.x+(.67*b-.48)*brow.y+.53*brow.z+.24*brow.w;
  float width=(.113-.056*b)*sweep(b,-1.,1.);
  skin=mix(skin, mix(liner,hair,.26),stroke(p.y-arch,width)*segment(b,-1.,1.));
  return skin;
}
vec3 portrait(vec3 n,vec3 p) {
  float side=sign(p.x);
  vec2 q=vec2(abs(p.x),p.y-155.);
  vec3 skin=vec3(1.,.899,.841);
  float warm=smoothstep(5.86,9.62,q.x)+.46*smoothstep(6.,10.,-q.y);
  skin=mix(skin,vec3(1.,.722,.692),warm*.46);
  skin=mix(skin,vec3(.965,.69,.646),.41*(1.-smoothstep(-.26,.66,n.z)));
  skin+=.038*glow(q-vec2(.25,-1.),vec2(5.,7.));
  if(p.z<2.55) return skin;
  skin=mix(skin,vec3(.941,.64,.64),smoothstep(1.5,8.,q.y)*.43);
  skin=makeup(skin,q,side);
  // Painted nose and a tiny highlight, over a real convex silhouette.
  vec2 a=vec2(p.x,q.y);
  skin=mix(skin,vec3(.96,.49,.5),.33*glow(a-vec2(.1,-3.5),vec2(.92,.52)));
  skin=mix(skin,vec3(.69,.34,.32),.69*spot(a-vec2(.13,-3.57),vec2(.154,.068)));
  skin=mix(skin,vec3(1.,.991,.931),.91*spot(a-vec2(-.13,-3.14),vec2(.14,.079)));
  float smile=.345+.21*lips.y-.56*lips.w;
  // Retain a tapered corner in silhouette when the lip is viewed edge-on.
  float x=q.x/(1.64+.36*lips.y+.16*lips.x+1.67*profile);
  float curve=-5.99+smile*x*x+.022*sin(x*4.6);
  float arc=max(0.,1.-x*x);
  float k=q.y-curve;
  skin=mix(skin,vec3(.974,.48,.55),.32*glow(vec2(q.x,k+.1),vec2(1.36,.29)));
  float drop=1.19*lips.x*arc;
  float line=stroke(k+.36*drop,(.047+.047*x+.72*drop)*pow(arc,.36))*aa(x-1.);
  vec3 mouth=mix(vec3(.455,.135,.177),vec3(.946,.411,.48),1.-smoothstep(-.7,-.17,k));
  mouth=mix(mouth,vec3(1.,.92,.85),smoothstep(.3,.5,lips.x)*smoothstep(-.03,.042,k));
  skin=mix(skin,mouth,line*(.94-.33*glow(vec2(x,.0),vec2(.3,1.))));
  skin+=.11*glow(vec2(q.x,k+drop+.39),vec2(.59,.092));
  return skin;
}`
