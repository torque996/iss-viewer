import * as THREE from 'three';
import * as satellite from 'satellite.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import issModelUrl from './assets/iss.glb?url';

{
const $ = id => document.getElementById(id);
const DEG = Math.PI / 180, RE = 6371;
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/';
const TW = 4096, TH = 2048, COLS = 10, ROWS = 5;
const FALLBACK_TLE = ['1 25544U 98067A   26347.83891784  .00004977  00000+0  95561-4 0  9996',
                      '2 25544  51.6312 130.9590 0007120 126.1271 234.0378 15.49864811599600'];

/* ---------- units ---------- */
let imperial = false;
try { const u = localStorage.getItem('issUnits'); imperial = u ? u === 'imperial' : /^en-US$|-(US|LR|MM)$/i.test(navigator.language || ''); } catch (e) {}
const fmtLen = km => imperial
  ? (km < 1.609 ? Math.round(km * 3280.84).toLocaleString() + ' ft' : (km / 1.609344 < 10 ? (km / 1.609344).toFixed(1) : Math.round(km / 1.609344).toLocaleString()) + ' mi')
  : (km < 1 ? Math.round(km * 1000) + ' m' : (km < 10 ? km.toFixed(1) : Math.round(km).toLocaleString()) + ' km');
const fmtAlt = km => imperial ? (km / 1.609344).toFixed(1) + ' mi' : km.toFixed(1) + ' km';
const fmtSpd = kmh => imperial ? Math.round(kmh / 1.609344).toLocaleString() + ' mph' : Math.round(kmh).toLocaleString() + ' km/h';
const fmtTemp = c => imperial ? Math.round(c * 9 / 5 + 32) + '°F' : Math.round(c) + '°C';
const fmtRain = mm => imperial ? (mm / 25.4).toFixed(2) + ' in' : mm + ' mm';

/* ---------- renderer / scene ---------- */
// Linear HDR rendering: scene → half-float target (4× MSAA) → bloom → AgX tone mapping + sRGB.
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.AgXToneMapping; renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
// Floating origin: everything lives in `world`, which is shifted each frame so the station sits at (0,0,0).
// That keeps the metre-scale station geometry, its shadows and the Cupola precise in 32-bit GPU maths.
const world = new THREE.Group(); scene.add(world);
const camera = new THREE.PerspectiveCamera(50, 1, 1e-5, 200);
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.22, 0.45, 0.95); composer.addPass(bloom);
composer.addPass(new OutputPass());
/* quality presets: pixel ratio, bloom, shadow resolution, atmosphere ray-march samples */
const QUALITY = {
  low: { label: 'Low', pr: 1, bloom: false, shadow: 0, ap: [6, 3], sky: [12, 4] },
  medium: { label: 'Medium', pr: 1.5, bloom: true, shadow: 1024, ap: [10, 4], sky: [20, 6] },
  high: { label: 'High', pr: 2, bloom: true, shadow: 2048, ap: [14, 6], sky: [32, 8] }
};
let quality = 'medium';
try { const q = localStorage.getItem('issQuality'); if (QUALITY[q]) quality = q; } catch (e) {}
function resize() {
  const pr = Math.min(devicePixelRatio || 1, QUALITY[quality].pr);
  renderer.setPixelRatio(pr); renderer.setSize(innerWidth, innerHeight, false);
  composer.setPixelRatio(pr); composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

function ll2v(lat, lon, r = 1) {
  const la = lat * DEG, lo = lon * DEG;
  return new THREE.Vector3(r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), -r * Math.cos(la) * Math.sin(lo));
}

/* ---------- textures: global layers + a sharp "detail" patch around the station ---------- */
function mkCanvas(w, h, fill) { const c = document.createElement('canvas'); c.width = w; c.height = h; if (fill) { const x = c.getContext('2d'); x.fillStyle = fill; x.fillRect(0, 0, w, h); } return c; }
const maxAniso = renderer.capabilities.getMaxAnisotropy();
function mkTex(c, srgb = true) { const t = new THREE.CanvasTexture(c); t.anisotropy = maxAniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; }
const tex = { day: mkTex(mkCanvas(64, 32, '#0a1c33')), night: mkTex(mkCanvas(64, 32, '#000')), viirs: mkTex(mkCanvas(64, 32)), cloud: mkTex(mkCanvas(64, 32, '#000'), false), geo: mkTex(mkCanvas(64, 32)) };
for (const t of Object.values(tex)) t.wrapS = THREE.RepeatWrapping;
function setTex(t, canvas) {   // texture storage is immutable in WebGL2: a size change needs a fresh GPU texture
  const o = t.image; if (o && (o.width !== canvas.width || o.height !== canvas.height)) t.dispose();
  t.image = canvas; t.needsUpdate = true;
}
const DL = {};
for (const k of ['S', 'V', 'I', 'G', 'N', 'F', 'C']) DL[k] = { tex: mkTex(mkCanvas(1, 1), k !== 'I'), win: new THREE.Vector4(0, 0, 0, 0) };
function setDetail(k, canvas, w) { setTex(DL[k].tex, canvas); DL[k].win.set(w.lon0, w.lat1, w.lonSpan, w.latSpan); }


/* Physically based atmosphere, single scattering (Rayleigh + Mie + ozone absorption), in Earth radii.
   Used by the Earth surface (aerial perspective, sunlight colour at sunrise/sunset) and the sky/limb shell. */
const ATMO_GLSL = `
const float RA = 1.0 + 100.0 / 6371.0;                 // top of the atmosphere
const vec3 BR = vec3(5.802, 13.558, 33.1) * 6.371;      // Rayleigh scattering (1e-6/m → per Earth radius)
const float BMS = 3.996 * 6.371, BME = 4.40 * 6.371;    // Mie scattering / extinction
const vec3 BO = vec3(0.650, 1.881, 0.085) * 6.371;      // ozone absorption
const float HR = 8.0 / 6371.0, HM = 1.2 / 6371.0;       // scale heights
uniform float SUN_E;
uniform int apN, lightN;
vec2 rsph(vec3 o, vec3 d, float r){ float b=dot(o,d), c=dot(o,o)-r*r, h=b*b-c; if(h<0.) return vec2(1e9,-1e9); h=sqrt(h); return vec2(-b-h,-b+h); }
vec3 dens(vec3 p){ float h=max(length(p)-1.,0.), hk=h*6371.; return vec3(exp(-h/HR), exp(-h/HM), max(0.,1.-abs(hk-25.)/15.)); }
vec3 ext(vec3 od){ return BR*od.x + BME*od.y + BO*od.z; }
vec3 sunTrans(vec3 p, vec3 s){                         // transmittance from p toward the sun (0 in Earth's shadow)
  vec2 e=rsph(p,s,0.9998); if(e.x<e.y && e.x>0.) return vec3(0.);
  float L=rsph(p,s,RA).y; if(L<=0.) return vec3(1.);
  float dt=L/float(lightN); vec3 od=vec3(0.);
  for(int i=0;i<16;i++){ if(i>=lightN) break; od+=dens(p+s*(dt*(float(i)+.5)))*dt; }
  return exp(-ext(od));
}
// in-scattered sunlight along o + d*t for t in [t0,t1]; trans = transmittance over the segment
vec3 scatter(vec3 o, vec3 d, float t0, float t1, vec3 s, int n, out vec3 trans){
  float mu=dot(d,s), g=0.76;
  float pR=3./(16.*3.14159)*(1.+mu*mu);
  float pM=3./(8.*3.14159)*((1.-g*g)*(1.+mu*mu))/((2.+g*g)*pow(max(1.+g*g-2.*g*mu,1e-4),1.5));
  float dt=(t1-t0)/float(n); vec3 od=vec3(0.), sR=vec3(0.), sM=vec3(0.);
  for(int i=0;i<48;i++){
    if(i>=n) break;
    vec3 p=o+d*(t0+dt*(float(i)+.5)); vec3 dn=dens(p)*dt;
    vec3 T=exp(-ext(od+dn*.5));
    vec3 Ts=sunTrans(p,s);
    sR+=T*Ts*dn.x; sM+=T*Ts*dn.y; od+=dn;
  }
  trans=exp(-ext(od));
  return SUN_E*(sR*BR*pR + sM*BMS*pM);
}
`;

/* ---------- earth ---------- */
const sunDir = new THREE.Vector3(1, 0, 0), moonDir = new THREE.Vector3(0, 0, 1);
const uTime = { value: 0 };
const RA_UNITS = 1 + 100 / 6371;
const SUN_E = { value: 6.0 }, apN = { value: 10 }, lightN = { value: 4 }, skyN = { value: 20 }, camE = { value: new THREE.Vector3() };
const earthMat = new THREE.ShaderMaterial({
  uniforms: {
    dayT: { value: tex.day }, nightT: { value: tex.night }, viirsT: { value: tex.viirs }, cloudT: { value: tex.cloud }, geoT: { value: tex.geo },
    dS: { value: DL.S.tex }, dV: { value: DL.V.tex }, dI: { value: DL.I.tex }, dG: { value: DL.G.tex }, dN: { value: DL.N.tex }, dF: { value: DL.F.tex }, dC: { value: DL.C.tex },
    wS: { value: DL.S.win }, wV: { value: DL.V.win }, wI: { value: DL.I.win }, wG: { value: DL.G.win }, wN: { value: DL.N.win }, wF: { value: DL.F.win }, wC: { value: DL.C.win },
    sunDir: { value: sunDir }, cloudsOn: { value: 1 }, geoOn: { value: 1 },
    moonDir: { value: moonDir }, moonPhase: { value: 0 }, uTime, lightOn: { value: 1 },
    tsCloud: { value: new THREE.Vector2(1, 1) }, tsGeo: { value: new THREE.Vector2(1, 1) }, sI: { value: new THREE.Vector2(1, 1) }, sG: { value: new THREE.Vector2(1, 1) }, cloudDetail: { value: 0 },
    SUN_E, apN, lightN, camE
  },
  vertexShader: `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec2 vUv; varying vec3 vN; varying vec3 vW;
    void main(){ vUv=uv; vN=position; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz;
      gl_Position=projectionMatrix*viewMatrix*w;
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `
    #include <common>
    #include <logdepthbuf_pars_fragment>
    ${ATMO_GLSL}
    uniform vec3 camE;
    uniform sampler2D dayT,nightT,viirsT,cloudT,geoT,dS,dV,dI,dG,dN,dF,dC;
    uniform vec4 wS,wV,wI,wG,wN,wF,wC; uniform vec3 sunDir,moonDir; uniform float cloudsOn,geoOn,moonPhase,uTime,lightOn,cloudDetail; uniform vec2 tsCloud,tsGeo,sI,sG;
    varying vec2 vUv; varying vec3 vN; varying vec3 vW;
    vec4 det(sampler2D t, vec4 w, float lat, float lon, out float m){
      if(w.z<=0.){ m=0.; return vec4(0.); }
      float x=mod(lon-w.x+720.,360.)/w.z, y=(w.y-lat)/w.w;
      m=smoothstep(0.,.06,x)*(1.-smoothstep(.94,1.,x))*smoothstep(0.,.06,y)*(1.-smoothstep(.94,1.,y));
      return texture2D(t,vec2(x,1.-y));
    }
    // smooth B-spline (bicubic) sampling from 4 bilinear taps: removes the stair-steps of upscaled cloud images
    vec4 cubicW(float v){ vec4 n=vec4(1.,2.,3.,4.)-v, s=n*n*n; float x=s.x, y=s.y-4.*s.x, z=s.z-4.*s.y+6.*s.x; return vec4(x,y,z,6.-x-y-z)/6.; }
    vec4 texBic(sampler2D t, vec2 uv, vec2 ts){
      uv=uv*ts-.5; vec2 f=fract(uv); uv-=f;
      vec4 xc=cubicW(f.x), yc=cubicW(f.y), c=uv.xxyy+vec2(-.5,1.5).xyxy;
      vec4 s=vec4(xc.xz+xc.yw,yc.xz+yc.yw), o=(c+vec4(xc.yw,yc.yw)/s)/ts.xxyy;
      float sx=s.x/(s.x+s.y), sy=s.z/(s.z+s.w);
      return mix(mix(texture2D(t,o.yw),texture2D(t,o.xw),sx),mix(texture2D(t,o.yz),texture2D(t,o.xz),sx),sy);
    }
    vec4 detB(sampler2D t, vec4 w, vec2 ts, float lat, float lon, out float m){
      if(w.z<=0.){ m=0.; return vec4(0.); }
      float x=mod(lon-w.x+720.,360.)/w.z, y=(w.y-lat)/w.w;
      m=smoothstep(0.,.06,x)*(1.-smoothstep(.94,1.,x))*smoothstep(0.,.06,y)*(1.-smoothstep(.94,1.,y));
      return texBic(t,vec2(x,1.-y),ts);
    }
    float h3(vec3 p){ p=fract(p*.3183099+vec3(.71,.113,.419)); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
    float vnoise(vec3 x){
      vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
      return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
                 mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);
    }
    void main(){
      #include <logdepthbuf_fragment>
      vec3 n=normalize(vN); vec3 V=normalize(camE-n);
      float mu=dot(n,sunDir);
      float la=asin(clamp(n.y,-1.,1.)), lo=atan(-n.z,n.x);
      float lat=degrees(la), lon=degrees(lo);
      vec3 bm=texture2D(dayT,vUv).rgb; vec4 vi=texture2D(viirsT,vUv); vec4 cl=texBic(cloudT,vUv,tsCloud);
      vec4 geo=texBic(geoT,vUv,tsGeo); vec3 L=texture2D(nightT,vUv).rgb;
      float m; vec4 d;
      d=det(dS,wS,lat,lon,m); bm=mix(bm,d.rgb,m*d.a);
      d=det(dF,wF,lat,lon,m); bm=mix(bm,d.rgb,m*d.a); float sharp=m*d.a;
      d=det(dC,wC,lat,lon,m); bm=mix(bm,d.rgb,m*d.a); sharp=max(sharp,m*d.a);
      d=det(dV,wV,lat,lon,m); vi=mix(vi,d,m);
      d=detB(dI,wI,sI,lat,lon,m); cl=mix(cl,d,m*d.a);
      d=detB(dG,wG,sG,lat,lon,m); geo=mix(geo,d,m);
      d=det(dN,wN,lat,lon,m); L=mix(L,d.rgb,m*d.a);
      float cov=cl.g*cloudsOn;
      float vw=vi.a*(1.-cov)*cloudsOn;
      // over the sharp patches keep only VIIRS clouds, so the sharp ground shows through clear sky
      vec3 vis=pow(vi.rgb,vec3(1./2.2)); float vl=dot(vis,vec3(.3,.59,.11)), vsat=max(vis.r,max(vis.g,vis.b))-min(vis.r,min(vis.g,vis.b));
      vw*=mix(1.,smoothstep(.3,.6,vl)*(1.-smoothstep(.1,.28,vsat)),sharp);
      vec3 surf=mix(bm,vi.rgb,vw);
      float ir=cl.r;
      float cloud=smoothstep(0.47,0.80,ir)*cov;
      // true-colour clouds from GeoColor (daytime): bright, grey pixels are cloud; clear ground keeps the sharp terrain
      float geoW=geo.a*geoOn*cloudsOn*smoothstep(0.08,0.30,mu);
      vec3 gsr=pow(geo.rgb,vec3(1./2.2)); float gl=dot(gsr,vec3(.3,.59,.11)), gs=max(gsr.r,max(gsr.g,gsr.b))-min(gsr.r,min(gsr.g,gsr.b));
      float gc=smoothstep(.26,.55,gl)*(1.-smoothstep(.10,.28,gs));
      cloud=mix(cloud,gc,geoW);
      // break up blocky cloud edges with swirled fractal detail (~2–15 km); cores and clear sky stay as observed,
      // and the effect fades out when the camera is far away
      vec3 np=n*520.;
      np+=1.4*vec3(vnoise(np*.45),vnoise(np*.45+5.2),vnoise(np*.45+9.7))-.7;
      float fn=.5*vnoise(np)+.3*vnoise(np*2.3+7.1)+.2*vnoise(np*5.1+3.7);
      float edge=smoothstep(0.,.45,cloud)*(1.-smoothstep(.55,1.,cloud));
      cloud=smoothstep(0.,1.,clamp(cloud+(fn-.5)*1.1*edge*cloudDetail,0.,1.));
      vec3 cloudCol=vec3(0.93,0.95,0.98)*(0.80+0.2*smoothstep(0.6,0.95,ir));
      cloudCol=mix(cloudCol,min(geo.rgb*1.3,vec3(1.)),geoW);
      // soft cloud shadows: sample cloud a little toward the sun
      vec3 east=vec3(-sin(lo),0.,-cos(lo)), north=vec3(-sin(la)*cos(lo),cos(la),sin(la)*sin(lo));
      vec2 sOff=vec2(dot(sunDir,east)/(6.2832*max(cos(la),.2)),dot(sunDir,north)/3.1416)*0.0014/max(mu,.15);
      float sh=smoothstep(0.47,0.80,texture2D(cloudT,vUv+sOff).r)*cov*(1.-geoW);
      surf*=1.-sh*0.35;
      vec3 day=mix(surf,cloudCol,cloud);
      // sunlight reaching the ground/cloud tops, reddened near the terminator by the real atmosphere
      vec3 Ts=sunTrans(n*1.0008,sunDir);
      vec3 Esun=SUN_E*Ts*max(mu,0.);
      vec3 sky=SUN_E*vec3(.035,.06,.11)*smoothstep(-.12,.25,mu);   // diffuse skylight
      vec3 col=day/3.14159*(Esun+sky);
      float ocean=step(bm.r+0.002,bm.b)*(1.-cloud)*(1.-vw);
      vec3 H=normalize(V+sunDir);
      col+=SUN_E*Ts*pow(max(dot(n,H),0.),140.)*0.35*ocean*step(0.,mu);  // sun glint on water
      float night=1.-smoothstep(-0.16,0.03,mu);
      vec3 lights=L*vec3(1.35,1.1,.75)*1.6*(1.-cloud*.8);
      vec3 nc=lights+vec3(.004,.005,.007)*cloud;
      col+=nc*night;
      // moonlight on clouds, land and ocean (with moon glint)
      float ml=max(dot(n,moonDir),0.)*moonPhase*night;
      col+=(surf*0.015+cloudCol*cloud*0.05)*vec3(.72,.82,1.)*ml;
      vec3 Hm=normalize(V+moonDir);
      col+=vec3(.75,.82,1.)*pow(max(dot(n,Hm),0.),220.)*0.15*ocean*ml;
      // simulated lightning: real cold storm tops (live infrared), invented flash timing
      vec2 g=vec2(lon,lat)/0.35, ci=floor(g), fp=fract(g);
      float h1=fract(sin(dot(ci,vec2(127.1,311.7)))*43758.5453);
      float h2=fract(sin(dot(ci,vec2(269.5,183.3)))*43758.5453);
      float h3=fract(sin(dot(ci,vec2(419.2,371.9)))*43758.5453);
      float P=2.5+7.*h1, tt=mod(uTime+h2*P,P);
      float fl=exp(-tt*22.)+0.7*exp(-abs(tt-0.16)*40.)+0.4*exp(-abs(tt-0.33)*45.);
      float dd=length(fp-vec2(.25+.5*h2,.25+.5*h3));
      float storm=smoothstep(0.86,0.95,ir)*cov*step(0.35,h3)*lightOn;
      col+=vec3(.78,.85,1.)*fl*exp(-dd*dd*14.)*storm*(0.05+2.5*night);
      // aerial perspective: what the atmosphere between the camera and this point adds and removes
      vec3 rd=n-camE; float tS=length(rd); rd/=tS;
      float tA=max(rsph(camE,rd,RA).x,0.);
      vec3 trans=vec3(1.), ins=vec3(0.);
      if(tA<tS) ins=scatter(camE,rd,tA,tS,sunDir,apN,trans);
      col=col*trans+ins;
      gl_FragColor=vec4(col,1.);
    }`
});
const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128), earthMat);
world.add(earth);

const atmoMat = new THREE.ShaderMaterial({
  uniforms: { sunDir: { value: sunDir }, SUN_E, apN: skyN, lightN, camE }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: `#include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec3 vO;
    void main(){ vO=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `#include <common>
    #include <logdepthbuf_pars_fragment>
    ${ATMO_GLSL}
    uniform vec3 sunDir, camE; varying vec3 vO;
    void main(){
      #include <logdepthbuf_fragment>
      vec3 rd=normalize(vO-camE);
      vec2 hit=rsph(camE,rd,0.9995); if(hit.x<hit.y && hit.x>0.) discard;                 // the Earth itself handles rays that hit it
      vec2 t=rsph(camE,rd,RA); float t0=max(t.x,0.);
      vec3 trans; vec3 c=scatter(camE,rd,t0,t.y,sunDir,apN,trans);
      // airglow: thin green (557.7 nm oxygen) band ~95 km up, with a faint orange layer, on the night side
      vec3 pm=camE+rd*dot(-camE,rd);                     // closest approach of the ray to Earth's centre
      float hk=(length(pm)-1.)*6371., dn=dot(normalize(pm),sunDir);
      float ng=1.-smoothstep(-0.2,0.05,dn);
      c+=(vec3(.12,.55,.18)*exp(-pow((hk-95.)/6.,2.))*0.5+vec3(.6,.25,.08)*exp(-pow((hk-150.)/20.,2.))*0.08)*ng;
      gl_FragColor=vec4(c,1.);
    }`
});
world.add(new THREE.Mesh(new THREE.SphereGeometry(RA_UNITS, 160, 80), atmoMat));

{ // stars
  const n = 4000, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = new THREE.Vector3(Math.random() - .5, Math.random() - .5, Math.random() - .5).normalize().multiplyScalar(120); p.set([v.x, v.y, v.z], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  world.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xcfd8ff, size: 1.3, sizeAttenuation: false, transparent: true, opacity: .8 })));
}

/* ---------- lights ---------- */
const sun = new THREE.DirectionalLight(0xfff4e6, 6); world.add(sun); world.add(sun.target);
sun.shadow.bias = -0.0008;
const earthshine = new THREE.DirectionalLight(0x9fc4ff, 0.3); world.add(earthshine); world.add(earthshine.target);
const ambient = new THREE.AmbientLight(0x8090a8, 0.02); world.add(ambient);
// reflection environment for the station's metal and foil: bright Earth below, black space above
const pmrem = new THREE.PMREMGenerator(renderer);
{
  const es = new THREE.Scene(); const g = new THREE.SphereGeometry(10, 32, 16);
  es.add(new THREE.Mesh(g, new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 p; void main(){ p=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying vec3 p; void main(){ float y=normalize(p).y; vec3 e=mix(vec3(.35,.45,.6),vec3(.55,.62,.7),smoothstep(-1.,-.6,y)); gl_FragColor=vec4(y<-.12?e:vec3(0.)+vec3(.02,.03,.05)*smoothstep(0.,-.12,y),1.); }' })));
  scene.environment = pmrem.fromScene(es, 0.02).texture;
}


/* ---------- ISS model (meters; x = velocity, y = zenith, z = x × y) ---------- */
function cellTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256; const x = c.getContext('2d');
  x.fillStyle = '#1b2a55'; x.fillRect(0, 0, 64, 256);
  x.strokeStyle = '#c9a85a'; x.lineWidth = 1.2;
  for (let i = 0; i <= 64; i += 16) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 256); x.stroke(); }
  for (let j = 0; j <= 256; j += 8) { x.strokeStyle = j % 64 ? 'rgba(120,150,220,.35)' : '#c9a85a'; x.beginPath(); x.moveTo(0, j); x.lineTo(64, j); x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.anisotropy = maxAniso; return t;
}
const sarjPort = new THREE.Group(), sarjStbd = new THREE.Group();
function buildISS() {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: .65, metalness: .1 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xb9b6ad, roughness: .45, metalness: .55 });
  const solar = new THREE.MeshStandardMaterial({ map: cellTexture(), roughness: .3, metalness: .5, side: THREE.DoubleSide });
  const rad = new THREE.MeshStandardMaterial({ color: 0xf7f7f2, roughness: .85, side: THREE.DoubleSide });
  const box = (sx, sy, sz, m, x, y, z, parent = g) => { const o = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m); o.position.set(x, y, z); parent.add(o); return o; };
  const cyl = (r, len, m, x, y, z, axis) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 20), m); o.position.set(x, y, z); if (axis === 'x') o.rotation.z = Math.PI / 2; if (axis === 'z') o.rotation.x = Math.PI / 2; g.add(o); return o; };
  // pressurized modules along the velocity axis
  cyl(2.2, 26, white, 9, 0, 0, 'x');          // Unity / Destiny / Harmony
  cyl(1.3, 4, metal, 24, 0, 0, 'x');          // PMA / docking port
  cyl(2.2, 7, white, 19, 0, 5.5, 'z');        // Columbus
  cyl(2.2, 11, white, 19, 0, -7.5, 'z');      // Kibo
  box(5, 1, 5, metal, 19, 0, -15.5);          // Kibo exposed facility
  cyl(2.05, 13, white, -10.5, 0, 0, 'x');     // Zarya
  cyl(2.1, 13, white, -23.5, 0, 0, 'x');      // Zvezda
  cyl(1.4, 7, metal, -33.5, 0, 0, 'x');       // docked vehicle
  for (const s of [1, -1]) box(1.6, .08, 13, solar, -25, 0, s * 9.5); // Zvezda wings
  // main truss above the lab
  box(4.5, 3.6, 110, metal, 2, 4.6, 0);
  // radiators
  for (const s of [1, -1]) { const r = box(3.2, .15, 22, rad, -4, 2.4, s * 20); r.rotation.x = s * .25; r.position.z = s * 18; r.scale.set(1, 1, .55); }
  // 4 solar array pairs on two rotating joints (SARJ)
  for (const [grp, s] of [[sarjStbd, 1], [sarjPort, -1]]) {
    grp.position.set(2, 4.6, 0); g.add(grp);
    for (const z of [34, 50]) for (const dir of [1, -1]) {
      box(35, .12, 11.6, solar, dir * 20.5, 0, s * z, grp);
      box(35, .3, .5, metal, dir * 20.5, 0, s * z, grp); // mast
    }
  }
  return g;
}
// `iss` is the station frame (metres; x = velocity, y = zenith, z = starboard). The simple procedural model shows
// until the detailed NASA model has loaded.
const iss = new THREE.Group(); world.add(iss);
const procISS = buildISS(); iss.add(procISS);
const nasa = { root: null, alpha: [], beta: [], cupola: null };
{
  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
  loader.load(issModelUrl, gltf => {
    const root = gltf.scene; iss.add(root); root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4();
    root.traverse(o => {
      if (o.isMesh) {
        o.castShadow = o.receiveShadow = true;
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) { m.envMapIntensity = 1; if (m.map) m.map.anisotropy = maxAniso; if (m.transparent && m.opacity > .9) m.transparent = false; }
      }
      if (/^Cupola$/i.test(o.name)) nasa.cupola = o;
    });
    // solar arrays: the alpha joints (SARJ) turn the outboard truss about the truss axis, the beta gimbals turn each
    // wing about its own long axis. Work out each wing's long axis and face normal from its bounding box.
    const issQ = iss.getWorldQuaternion(new THREE.Quaternion()); inv.copy(iss.matrixWorld).invert();
    const wingAxes = mesh => {
      const b = new THREE.Box3().setFromObject(mesh).applyMatrix4(inv), s = b.getSize(new THREE.Vector3()).toArray();
      const ax = k => new THREE.Vector3().setComponent(k, 1), o = [0, 1, 2].sort((a, c) => s[a] - s[c]);
      return { n: ax(o[0]), L: ax(o[2]) };   // thinnest = face normal, longest = wing axis (station frame)
    };
    const toParent = (o, v) => v.clone().applyQuaternion(o.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(issQ)).normalize();
    for (const name of ['PORT_ALPHA_ROT', 'STBD_ALPHA_ROT']) {
      const j = root.getObjectByName(name); if (!j) continue;
      let arr = null; j.traverse(o => { if (!arr && o.isMesh && /array/i.test(o.name)) arr = o; });
      const L0 = arr ? wingAxes(arr).L : new THREE.Vector3(1, 0, 0);
      nasa.alpha.push({ j, q0: j.quaternion.clone(), axis: toParent(j, new THREE.Vector3(0, 0, 1)), a0: Math.atan2(L0.y, L0.x) });
    }
    nasa.beta = [];
    root.traverse(o => {
      if (!/_BETA_ROT/i.test(o.name)) return;
      let arr = null; o.traverse(m => { if (!arr && m.isMesh && /array/i.test(m.name)) arr = m; });
      if (!arr) return;
      const w = wingAxes(arr);
      nasa.beta.push({ j: o, q0: o.quaternion.clone(), L: toParent(o, w.L), n: toParent(o, w.n) });
    });
    procISS.visible = false; nasa.root = root;
    cupola.position.set(-4.45, -6.85, -6.65);
    // NASA parts around the Cupola (its shell and Node 3) are hidden while we are inside our own Cupola interior
    const near = new THREE.Sphere(new THREE.Vector3(-4.45, -7.4, -6.65), 2.4); nasa.nearCupola = [];
    root.traverse(o => {
      if (!o.isMesh) return; const bb = new THREE.Box3().setFromObject(o).applyMatrix4(inv), sz = bb.getSize(new THREE.Vector3());
      if (bb.intersectsSphere(near) && (/^(Node3|Cupola)/i.test(o.name) || Math.max(sz.x, sz.y, sz.z) < 3)) nasa.nearCupola.push(o);
    });
  }, undefined, e => console.warn('NASA ISS model failed to load; keeping the simple model', e));
}

/* ---------- the Cupola: 7-window observation dome on Node 3's Earth-facing port (true scale, metres) ---------- */
const cupola = new THREE.Group();
{
  const white = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: .65, metalness: .1 });
  const node3 = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 7, 24), white); node3.rotation.x = Math.PI / 2; node3.position.set(-1.5, 0, -5.5); procISS.add(node3);
  const panel = new THREE.MeshStandardMaterial({ color: 0xe9e7e1, roughness: .85, metalness: .05, emissive: 0x2a2a27, side: THREE.DoubleSide });
  const frameM = new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: .4, metalness: .7, emissive: 0x0a0b0c, side: THREE.DoubleSide });
  const glass = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: .05, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const rail = new THREE.MeshStandardMaterial({ color: 0x5d7088, roughness: .5, metalness: .4 });
  const screen = new THREE.MeshStandardMaterial({ color: 0x0a1118, emissive: 0x123a58, roughness: .3 });
  const H = 1.5, Rb = 1.35, Rt = .62;
  const hex = (r, y) => Array.from({ length: 6 }, (_, k) => new THREE.Vector3(r * Math.cos(k * Math.PI / 3 + Math.PI / 6), y, r * Math.sin(k * Math.PI / 3 + Math.PI / 6)));
  const B = hex(Rb, 0), T = hex(Rt, -H);
  const mesh = (pos, mat) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); cupola.add(new THREE.Mesh(g, mat)); };
  function ring(q, f1, f2, mat) {   // band between the quad inset by f1 and by f2 toward its centre
    const c = q.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(.25);
    const o = q.map(v => v.clone().lerp(c, f1)), i = q.map(v => v.clone().lerp(c, f2)), pos = [];
    for (let k = 0; k < 4; k++) { const a = o[k], b = o[(k + 1) % 4], ci = i[(k + 1) % 4], d = i[k]; pos.push(...a.toArray(), ...b.toArray(), ...ci.toArray(), ...a.toArray(), ...ci.toArray(), ...d.toArray()); }
    mesh(pos, mat); return i;
  }
  for (let k = 0; k < 6; k++) {   // six trapezoidal side windows
    const q = [B[k], B[(k + 1) % 6], T[(k + 1) % 6], T[k]];
    ring(q, 0, .15, panel); const w = ring(q, .15, .23, frameM);
    mesh([...w[0].toArray(), ...w[1].toArray(), ...w[2].toArray(), ...w[0].toArray(), ...w[2].toArray(), ...w[3].toArray()], glass);
  }
  const flat = g => { g.rotateX(Math.PI / 2); g.translate(0, -H, 0); return g; };
  const hs = new THREE.Shape(T.map(v => new THREE.Vector2(v.x, v.z))); const hole = new THREE.Path(); hole.absarc(0, 0, .48, 0, Math.PI * 2, true); hs.holes.push(hole);
  cupola.add(new THREE.Mesh(flat(new THREE.ShapeGeometry(hs, 48)), panel));                   // central panel
  cupola.add(new THREE.Mesh(flat(new THREE.RingGeometry(.40, .48, 64)), frameM));            // 80 cm window frame
  cupola.add(new THREE.Mesh(flat(new THREE.CircleGeometry(.40, 64)), glass));
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(Rb * 1.03, Rb * 1.03, .9, 48, 1, true), panel); wall.position.y = .45; cupola.add(wall);
  const coll = new THREE.Shape(); coll.absarc(0, 0, Rb * 1.03, 0, Math.PI * 2, false);   // collar closing the gap between hexagon and round hatch
  coll.holes.push(new THREE.Path(B.map(v => new THREE.Vector2(v.x, v.z))));
  const cg = new THREE.ShapeGeometry(coll, 48); cg.rotateX(Math.PI / 2); cupola.add(new THREE.Mesh(cg, panel));
  const hatch = new THREE.Mesh(new THREE.TorusGeometry(Rb * 1.01, .045, 8, 48), frameM); hatch.rotation.x = Math.PI / 2; cupola.add(hatch);
  for (const k of [0, 2, 4]) {   // handrails along the base
    const a = B[k], b = B[(k + 1) % 6], m = a.clone().add(b).multiplyScalar(.5).multiplyScalar(.9); m.y = .12;
    const r = new THREE.Mesh(new THREE.CylinderGeometry(.016, .016, a.distanceTo(b) * .6, 8), rail);
    r.position.copy(m); r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); cupola.add(r);
  }
  for (const [k, dy] of [[1, .32], [3, .3]]) {   // robotic workstation screens near the hatch
    const a = B[k], b = B[(k + 1) % 6], m = a.clone().add(b).multiplyScalar(.5).multiplyScalar(.93); m.y = dy;
    const s = new THREE.Mesh(new THREE.BoxGeometry(.3, .19, .02), screen); s.position.copy(m); s.lookAt(0, dy - .1, 0); cupola.add(s);
  }
  cupola.position.set(-1.5, -2.2, -5.5); iss.add(cupola);
}

/* ---------- aurora: NOAA OVATION forecast drawn on stacked shells 100–260 km up ---------- */
const aurC = mkCanvas(360, 181, '#000'), aurTex = new THREE.CanvasTexture(aurC);
aurTex.wrapS = THREE.RepeatWrapping; aurTex.generateMipmaps = false; aurTex.minFilter = THREE.LinearFilter;
const aurOn = { value: 1 };
const shellVS = `#include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec3 vN; varying vec3 vW;
    void main(){ vN=normalize(position); vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w;
    #include <logdepthbuf_vertex>
    }`;
Array.from({ length: 14 }, (_, i) => 100 + i * 12).forEach((km, i, arr) => world.add(new THREE.Mesh(new THREE.SphereGeometry(1 + km / RE, 192, 96), new THREE.ShaderMaterial({
  uniforms: { aurT: { value: aurTex }, sunDir: { value: sunDir }, uTime, aurOn, layer: { value: i / (arr.length - 1) } },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: shellVS,
  fragmentShader: `#include <common>
    #include <logdepthbuf_pars_fragment>
    uniform sampler2D aurT; uniform vec3 sunDir; uniform float uTime,aurOn,layer; varying vec3 vN; varying vec3 vW;
    void main(){
      #include <logdepthbuf_fragment>
      vec3 n=normalize(vN);
      float lat=degrees(asin(clamp(n.y,-1.,1.))), lon=degrees(atan(-n.z,n.x));
      float a=texture2D(aurT,vec2(fract((lon+.5)/360.),(lat+90.5)/181.)).r;
      float I=smoothstep(0.03,0.4,a)*aurOn;
      float dark=1.-smoothstep(-0.14,0.,dot(n,sunDir));
      float rays=clamp(0.5+0.5*sin(lon*3.7+2.*sin(lat*1.3+uTime*0.05)+uTime*0.3)*sin(lon*7.1-uTime*0.5+lat*0.5),0.,1.);
      rays=0.35+0.65*rays*rays;
      vec3 c=mix(vec3(.25,1.,.45),vec3(.9,.25,.4),smoothstep(0.55,1.,layer));
      float fall=(1.-layer)*(1.-layer)*0.9+0.1;
      vec3 V=normalize(cameraPosition-vW);
      float graze=1./max(abs(dot(n,V)),0.25);
      gl_FragColor=vec4(c*I*dark*rays*fall*graze*0.036,1.);
    }`
}))));
async function loadAurora() {
  try {
    const j = await (await fetch('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json')).json();
    const img = new ImageData(360, 181);
    for (const [lo, la, v] of j.coordinates) { const x = ((Math.round(lo) % 360) + 360) % 360, y = 90 - Math.round(la); if (y < 0 || y > 180) continue; const k = (y * 360 + x) * 4; img.data[k] = Math.min(255, v * 2.55); img.data[k + 3] = 255; }
    aurC.getContext('2d').putImageData(img, 0, 0); aurTex.needsUpdate = true;
    $('srcAur').textContent = 'the NOAA SWPC OVATION forecast for ' + String(j['Forecast Time']).slice(11, 16) + ' UTC';
  } catch (e) { $('srcAur').textContent = 'NOAA (forecast unavailable right now)'; }
}

/* ---------- the Moon (true size and distance, lit by the sun) ---------- */
const moonMesh = new THREE.Mesh(new THREE.SphereGeometry(1737.4 / RE, 64, 32), new THREE.ShaderMaterial({
  uniforms: { sunDir: { value: sunDir } }, vertexShader: shellVS,
  fragmentShader: `#include <common>
    #include <logdepthbuf_pars_fragment>
    uniform vec3 sunDir; varying vec3 vN; varying vec3 vW;
    void main(){
      #include <logdepthbuf_fragment>
      vec3 n=normalize(vN);
      float al=0.55+0.13*sin(n.x*9.)*sin(n.y*7.+1.)*sin(n.z*8.+2.)-0.1*smoothstep(.3,.9,sin(n.x*4.+n.y*3.)*sin(n.z*5.-1.));
      gl_FragColor=vec4(vec3(al)*vec3(1.,.98,.95)*max(dot(n,sunDir),0.)*1.5,1.);
    }`
}));
world.add(moonMesh);

/* ---------- next stop: cities and landmarks along the coming ground track ---------- */
const PLACES = `Tokyo|Japan|35.68|139.69|c
Mount Fuji|Japan|35.36|138.73|l
Osaka|Japan|34.69|135.50|c
Seoul|South Korea|37.57|126.98|c
Beijing|China|39.90|116.40|c
Shanghai|China|31.23|121.47|c
Guangzhou|China|23.13|113.26|c
Hong Kong|China|22.32|114.17|c
Chengdu|China|30.66|104.07|c
Wuhan|China|30.59|114.31|c
Xi’an|China|34.34|108.94|c
Three Gorges Dam|China|30.82|111.00|l
Gobi Desert|Mongolia and China|43.00|105.00|l
Ulaanbaatar|Mongolia|47.89|106.91|c
Lake Baikal|Russia|53.50|108.20|l
Taipei|Taiwan|25.03|121.57|c
Manila|Philippines|14.60|120.98|c
Mariana Trench (Challenger Deep)|Pacific Ocean|11.35|142.20|l
Guam|USA|13.44|144.79|l
Hanoi|Vietnam|21.03|105.85|c
Ho Chi Minh City|Vietnam|10.82|106.63|c
Angkor Wat|Cambodia|13.41|103.87|l
Bangkok|Thailand|13.76|100.50|c
Yangon|Myanmar|16.84|96.17|c
Kuala Lumpur|Malaysia|3.14|101.69|c
Singapore|Singapore|1.35|103.82|c
Mount Kinabalu|Borneo, Malaysia|6.08|116.56|l
Jakarta|Indonesia|-6.21|106.85|c
Krakatoa|Indonesia|-6.10|105.42|l
Surabaya|Indonesia|-7.26|112.75|c
Bali|Indonesia|-8.34|115.09|l
Port Moresby|Papua New Guinea|-9.44|147.18|c
Dhaka|Bangladesh|23.81|90.41|c
Kolkata|India|22.57|88.36|c
Delhi|India|28.61|77.21|c
Taj Mahal|Agra, India|27.18|78.04|l
Mumbai|India|19.08|72.88|c
Bengaluru|India|12.97|77.59|c
Chennai|India|13.08|80.27|c
Hyderabad|India|17.39|78.49|c
Colombo|Sri Lanka|6.93|79.86|c
Maldives|Indian Ocean|3.20|73.20|l
Kathmandu|Nepal|27.72|85.32|c
Mount Everest|Nepal and China|27.99|86.93|l
Karachi|Pakistan|24.86|67.01|c
Lahore|Pakistan|31.55|74.34|c
Kabul|Afghanistan|34.53|69.17|c
Tashkent|Uzbekistan|41.30|69.24|c
Almaty|Kazakhstan|43.24|76.89|c
Astana|Kazakhstan|51.17|71.43|c
Baikonur Cosmodrome|Kazakhstan|45.96|63.31|l
Aral Sea|Kazakhstan and Uzbekistan|45.00|60.00|l
Caspian Sea|Central Asia|41.50|50.50|l
Tehran|Iran|35.69|51.39|c
Baghdad|Iraq|33.31|44.36|c
Riyadh|Saudi Arabia|24.71|46.68|c
Jeddah|Saudi Arabia|21.49|39.19|c
Dubai|UAE|25.20|55.27|c
Doha|Qatar|25.29|51.53|c
Muscat|Oman|23.59|58.41|c
Socotra|Yemen|12.50|53.90|l
Istanbul|Türkiye|41.01|28.98|c
Ankara|Türkiye|39.93|32.86|c
Tel Aviv|Israel|32.09|34.78|c
Dead Sea|Israel and Jordan|31.50|35.50|l
Suez Canal|Egypt|30.60|32.33|l
Cairo and the Pyramids of Giza|Egypt|30.04|31.24|c
Alexandria|Egypt|31.20|29.92|c
Khartoum|Sudan|15.50|32.56|c
Addis Ababa|Ethiopia|9.03|38.74|c
Nairobi|Kenya|-1.29|36.82|c
Mount Kilimanjaro|Tanzania|-3.07|37.35|l
Lake Victoria|East Africa|-1.00|33.00|l
Kampala|Uganda|0.35|32.58|c
Dar es Salaam|Tanzania|-6.79|39.21|c
Kinshasa|DR Congo|-4.44|15.27|c
Luanda|Angola|-8.84|13.23|c
Lake Chad|Chad|13.20|14.40|l
Tibesti Mountains|Chad|21.00|17.50|l
Lagos|Nigeria|6.52|3.38|c
Abuja|Nigeria|9.08|7.40|c
Accra|Ghana|5.60|-0.19|c
Abidjan|Côte d’Ivoire|5.36|-4.01|c
Dakar|Senegal|14.72|-17.47|c
Eye of the Sahara (Richat Structure)|Mauritania|21.12|-11.40|l
Casablanca|Morocco|33.57|-7.59|c
Algiers|Algeria|36.75|3.06|c
Tunis|Tunisia|36.81|10.18|c
Johannesburg|South Africa|-26.20|28.05|c
Cape Town|South Africa|-33.92|18.42|c
Durban|South Africa|-29.86|31.02|c
Sossusvlei, Namib Desert|Namibia|-24.73|15.29|l
Okavango Delta|Botswana|-19.30|22.90|l
Victoria Falls|Zambia and Zimbabwe|-17.92|25.86|l
Harare|Zimbabwe|-17.83|31.05|c
Lusaka|Zambia|-15.39|28.32|c
Antananarivo|Madagascar|-18.88|47.51|c
Mauritius|Indian Ocean|-20.20|57.50|l
Kerguelen Islands|Southern Indian Ocean|-49.35|70.22|l
Moscow|Russia|55.76|37.62|c
Kyiv|Ukraine|50.45|30.52|c
Warsaw|Poland|52.23|21.01|c
Berlin|Germany|52.52|13.40|c
Prague|Czechia|50.08|14.44|c
Vienna|Austria|48.21|16.37|c
Budapest|Hungary|47.50|19.04|c
Bucharest|Romania|44.43|26.10|c
Athens|Greece|37.98|23.73|c
Rome|Italy|41.90|12.50|c
Mount Etna|Sicily, Italy|37.75|14.99|l
Milan|Italy|45.46|9.19|c
Mont Blanc|France and Italy|45.83|6.86|l
Munich|Germany|48.14|11.58|c
Zurich|Switzerland|47.38|8.54|c
Paris|France|48.86|2.35|c
London|United Kingdom|51.51|-0.13|c
Amsterdam|Netherlands|52.37|4.90|c
Brussels|Belgium|50.85|4.35|c
Dublin|Ireland|53.35|-6.26|c
Barcelona|Spain|41.39|2.17|c
Madrid|Spain|40.42|-3.70|c
Lisbon|Portugal|38.72|-9.14|c
Strait of Gibraltar|Spain and Morocco|35.97|-5.60|l
Azores|Portugal|38.70|-27.20|l
Canary Islands|Spain|28.30|-16.50|l
Cape Verde|Atlantic Ocean|15.10|-23.60|l
Ascension Island|South Atlantic|-7.95|-14.36|l
Saint Helena|South Atlantic|-15.97|-5.70|l
Tristan da Cunha|South Atlantic|-37.10|-12.28|l
Bermuda|Atlantic Ocean|32.30|-64.78|l
New York City|USA|40.71|-74.01|c
Washington, D.C.|USA|38.91|-77.04|c
Boston|USA|42.36|-71.06|c
Philadelphia|USA|39.95|-75.17|c
Toronto|Canada|43.65|-79.38|c
Montreal|Canada|45.50|-73.57|c
Chicago|USA|41.88|-87.63|c
Detroit|USA|42.33|-83.05|c
Minneapolis|USA|44.98|-93.27|c
Atlanta|USA|33.75|-84.39|c
Cape Canaveral|Florida, USA|28.39|-80.60|l
Miami|USA|25.76|-80.19|c
Bahamas|Caribbean|24.25|-76.00|l
Havana|Cuba|23.11|-82.37|c
New Orleans|USA|29.95|-90.07|c
Houston|USA|29.76|-95.37|c
Dallas|USA|32.78|-96.80|c
Denver|USA|39.74|-104.99|c
Yellowstone|USA|44.43|-110.59|l
Salt Lake City|USA|40.76|-111.89|c
Grand Canyon|USA|36.10|-112.11|l
Phoenix|USA|33.45|-112.07|c
Las Vegas|USA|36.17|-115.14|c
Los Angeles|USA|34.05|-118.24|c
San Diego|USA|32.72|-117.16|c
San Francisco|USA|37.77|-122.42|c
Seattle|USA|47.61|-122.33|c
Vancouver|Canada|49.28|-123.12|c
Calgary|Canada|51.05|-114.07|c
Honolulu|Hawaii, USA|21.31|-157.86|c
Kīlauea volcano|Hawaii, USA|19.41|-155.29|l
Midway Atoll|Pacific Ocean|28.20|-177.37|l
Kiritimati (Christmas Island)|Kiribati|1.87|-157.40|l
Mexico City|Mexico|19.43|-99.13|c
Guadalajara|Mexico|20.66|-103.35|c
Monterrey|Mexico|25.69|-100.32|c
Guatemala City|Guatemala|14.63|-90.51|c
Panama Canal|Panama|8.98|-79.52|l
Galápagos Islands|Ecuador|-0.50|-90.50|l
Bogotá|Colombia|4.71|-74.07|c
Caracas|Venezuela|10.48|-66.90|c
Kourou spaceport|French Guiana|5.24|-52.77|l
Quito|Ecuador|-0.18|-78.47|c
Lima|Peru|-12.05|-77.04|c
Lake Titicaca|Peru and Bolivia|-15.80|-69.40|l
La Paz|Bolivia|-16.49|-68.12|c
Atacama Desert|Chile|-23.50|-69.00|l
Santiago|Chile|-33.45|-70.67|c
Aconcagua|Argentina|-32.65|-70.01|l
Buenos Aires|Argentina|-34.60|-58.38|c
Montevideo|Uruguay|-34.90|-56.16|c
Iguazu Falls|Argentina and Brazil|-25.69|-54.44|l
São Paulo|Brazil|-23.55|-46.63|c
Rio de Janeiro|Brazil|-22.91|-43.17|c
Brasília|Brazil|-15.79|-47.88|c
Salvador|Brazil|-12.97|-38.50|c
Recife|Brazil|-8.05|-34.88|c
Manaus|Brazil|-3.12|-60.02|c
Mouth of the Amazon|Brazil|-0.50|-50.00|l
Patagonian Ice Fields|Chile and Argentina|-49.50|-73.50|l
Strait of Magellan|Chile|-53.00|-70.50|l
Falkland Islands|South Atlantic|-51.70|-59.00|l
Easter Island|Chile|-27.11|-109.35|l
Point Nemo (farthest point from land)|South Pacific|-48.88|-123.39|l
Pitcairn Islands|South Pacific|-25.07|-130.10|l
Tahiti|French Polynesia|-17.65|-149.43|l
Samoa|South Pacific|-13.80|-172.10|l
Fiji|South Pacific|-17.70|178.00|l
New Caledonia|South Pacific|-21.50|165.50|l
Auckland|New Zealand|-36.85|174.76|c
Wellington|New Zealand|-41.29|174.78|c
Aoraki / Mount Cook|New Zealand|-43.60|170.14|l
Sydney|Australia|-33.87|151.21|c
Melbourne|Australia|-37.81|144.96|c
Brisbane|Australia|-27.47|153.03|c
Great Barrier Reef|Australia|-18.29|147.70|l
Tasmania|Australia|-42.00|146.60|l
Adelaide|Australia|-34.93|138.60|c
Uluru|Australia|-25.34|131.04|l
Darwin|Australia|-12.46|130.84|c
Perth|Australia|-31.95|115.86|c`.split('\n').map(l => { const [name, where, la, lo, t] = l.split('|'); return { name, where, type: t === 'l' ? 'Landmark' : 'City', v: ll2v(+la, +lo) }; });
const stopMarker = new THREE.Mesh(new THREE.RingGeometry(0.55, 1, 48), new THREE.MeshBasicMaterial({ color: 0x6ad7ff, transparent: true, opacity: .9, side: THREE.DoubleSide, depthWrite: false }));
stopMarker.visible = false; world.add(stopMarker);
let stops = [];

/* ---------- ground track + nadir line ---------- */
const mkLine = (color, opacity) => new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
const pastLine = mkLine(0x9fb3cc, .45), futLine = mkLine(0x6ad7ff, .9), nadir = mkLine(0xffffff, .35);
world.add(pastLine, futLine, nadir);
const nadirPos = new THREE.BufferAttribute(new Float32Array(6), 3); nadir.geometry.setAttribute('position', nadirPos);

/* ---------- orbit / sun math ---------- */
let satrec = satellite.twoline2satrec(...FALLBACK_TLE), tleLabel = 'built-in TLE (fallback)';
function issAt(date) {
  const pv = satellite.propagate(satrec, date);
  if (!pv || !pv.position) return null;
  const gd = satellite.eciToGeodetic(pv.position, satellite.gstime(date));
  const lat = gd.latitude / DEG, lon = satellite.degreesLong(gd.longitude), h = gd.height;
  const v = pv.velocity; const spd = Math.hypot(v.x, v.y, v.z);
  return { lat, lon, h, spd, p: ll2v(lat, lon, (RE + h) / RE) };
}
function sunAt(date) {
  const n = (date.getTime() - 946728000000) / 86400000;
  const L = (280.460 + 0.9856474 * n) % 360, g = (357.528 + 0.9856003 * n) * DEG;
  const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG;
  const eps = (23.439 - 0.0000004 * n) * DEG;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) / DEG;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam)) / DEG;
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  let lon = ((ra - gmst) % 360 + 540) % 360 - 180;
  return { lat: dec, lon, v: ll2v(dec, lon), lam: lam / DEG };
}
function moonAt(date) {   // low-precision lunar position (~0.3°)
  const d = (date.getTime() - 946728000000) / 86400000;
  const L = (218.316 + 13.176396 * d) * DEG, M = (134.963 + 13.064993 * d) * DEG, F = (93.272 + 13.229350 * d) * DEG;
  const lam = L + 6.289 * DEG * Math.sin(M), bet = 5.128 * DEG * Math.sin(F), dist = 385001 - 20905 * Math.cos(M), eps = 23.439 * DEG;
  const x = Math.cos(bet) * Math.cos(lam), y = Math.cos(eps) * Math.cos(bet) * Math.sin(lam) - Math.sin(eps) * Math.sin(bet), z = Math.sin(eps) * Math.cos(bet) * Math.sin(lam) + Math.cos(eps) * Math.sin(bet);
  const ra = Math.atan2(y, x) / DEG, dec = Math.asin(z) / DEG, gmst = (280.46061837 + 360.98564736629 * d) % 360;
  const lon = ((ra - gmst) % 360 + 540) % 360 - 180;
  return { lat: dec, lon, v: ll2v(dec, lon), dist, lam: ((lam / DEG) % 360 + 360) % 360 };
}
const inShadow = (p, s) => { const a = p.dot(s); return a < 0 && p.clone().sub(s.clone().multiplyScalar(a)).length() < 1; };

async function loadTLE() {
  const srcs = [
    async () => { const j = await (await fetch('https://api.wheretheiss.at/v1/satellites/25544/tles')).json(); return [j.line1, j.line2]; },
    async () => { const t = (await (await fetch('https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE')).text()).trim().split(/\r?\n/); return [t[1], t[2]]; }
  ];
  for (const s of srcs) {
    try { const [l1, l2] = await s(); const r = satellite.twoline2satrec(l1.trim(), l2.trim()); if (r && !r.error) { satrec = r; break; } } catch (e) {}
  }
  const ep = satrec.jdsatepoch ? new Date((satrec.jdsatepoch - 2440587.5) * 86400000) : null;
  const ageH = ep ? (Date.now() - ep) / 3600000 : 0;
  tleLabel = 'SGP4 propagation of the latest NORAD TLE' + (ep ? ', epoch ' + ep.toISOString().slice(0, 16).replace('T', ' ') + ' UTC (' + ageH.toFixed(0) + ' h old)' : '');
  $('srcTle').textContent = tleLabel;
  $('live').classList.add('on');
  updateTrack(); updateEclipse();
}

/* ---------- tile loading (two priority queues; stale detail requests are dropped) ---------- */
let qActive = 0, qDone = 0, qTotal = 0; const hiQ = [], loQ = [];
const gens = { D: 0, F: 0, C: 0 };   // one generation counter per patch; older requests are dropped
const stale = g => g != null && gens[g.k] !== g.n;
function progress() { const b = $('bar'); b.style.width = (qTotal ? 100 * qDone / qTotal : 100) + '%'; b.style.opacity = qDone >= qTotal ? 0 : 1; }
function getBitmap(url, gen, hi) {
  qTotal++; progress();
  return new Promise(res => { const j = { url, res, gen }; if (hi && gen == null) hiQ.unshift(j); else (gen != null ? hiQ : loQ).push(j); pump(); });   // live-time probes jump the queue
}
async function fetchBitmap(url) { try { const r = await fetch(url); if (!r.ok) return null; const b = await r.blob(); if (!/^image/.test(b.type)) return null; return await createImageBitmap(b); } catch (e) { return null; } }
function pump() {
  while (qActive < 10 && (hiQ.length || loQ.length)) {
    const j = hiQ.length ? hiQ.shift() : loQ.shift();
    if (stale(j.gen)) { qDone++; progress(); j.res(null); continue; }
    qActive++;
    fetchBitmap(j.url).then(bm => { qActive--; qDone++; progress(); j.res(bm); pump(); });
  }
}

/* ---------- windowed raster drawing ----------
   A window is {lon0, lat1, lonSpan, latSpan}: west edge, north edge and size in degrees.
   GIBS EPSG:4326 tiles are 512 px; level L tiles span 288/2^L degrees. */
const GLOBAL = { lon0: -180, lat1: 90, lonSpan: 360, latSpan: 180 };
const tileDeg = L => 288 / 2 ** L;
const levelFor = (pxPerDeg, maxL) => Math.max(0, Math.min(maxL, Math.ceil(Math.log2(pxPerDeg * 288 / 512) - 0.15)));
const wrap180 = a => ((a % 360) + 540) % 360 - 180;
const tileURL = (layer, time, set, L, r, c, ext) => `${GIBS}${layer}/default/${time}/${set}/${L}/${r}/${c}.${ext}`;
function tilesFor(win, L) {
  const T = tileDeg(L), nc = Math.ceil(360 / T - 1e-9), nr = Math.ceil(180 / T - 1e-9), out = [];
  const r0 = Math.max(0, Math.floor((90 - win.lat1) / T + 1e-9)), r1 = Math.min(nr - 1, Math.ceil((90 - win.lat1 + win.latSpan) / T - 1e-9) - 1);
  const c0 = Math.floor((win.lon0 + 180) / T + 1e-9), c1 = Math.ceil((win.lon0 + win.lonSpan + 180) / T - 1e-9) - 1;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= Math.min(c1, c0 + nc - 1); c++) out.push({ r, c: ((c % nc) + nc) % nc, lon0: -180 + c * T, lat1: 90 - r * T, T });
  return out;
}
async function drawSimple(win, W, H, L, urlFn, gen, filter) {
  const cv = mkCanvas(W, H), x = cv.getContext('2d');
  await Promise.all(tilesFor(win, L).filter(t => !filter || filter(t)).map(t => getBitmap(urlFn(t), gen).then(bm => {
    if (!bm) return;
    x.drawImage(bm, (t.lon0 - win.lon0) / win.lonSpan * W, (win.lat1 - t.lat1) / win.latSpan * H, t.T / win.lonSpan * W + .6, t.T / win.latSpan * H + .6);
  })));
  return stale(gen) ? null : cv;
}
const ymd = d => d.toISOString().slice(0, 10);
async function drawViirs(win, W, H, gen) {
  const L = levelFor(W / win.lonSpan, 8), V = 'VIIRS_NOAA20_CorrectedReflectance_TrueColor';
  const days = [ymd(new Date()), ymd(new Date(Date.now() - 86400000))];
  const [a, b] = await Promise.all(days.map(dd => drawSimple(win, W, H, L, t => tileURL(V, dd, '250m', L, t.r, t.c, 'jpg'), gen)));
  if (!a || !b) return null;
  const A = a.getContext('2d').getImageData(0, 0, W, H), o = A.data, q = b.getContext('2d').getImageData(0, 0, W, H).data;
  for (let i = 0; i < o.length; i += 4) {
    if (o[i + 3] > 200 && o[i] + o[i + 1] + o[i + 2] > 18) continue;
    if (q[i + 3] > 200 && q[i] + q[i + 1] + q[i + 2] > 18) { o[i] = q[i]; o[i + 1] = q[i + 1]; o[i + 2] = q[i + 2]; o[i + 3] = 255; } else o[i + 3] = 0;
  }
  a.getContext('2d').putImageData(A, 0, 0); return a;
}

/* geostationary layers: blend the satellites, each weighted by how squarely it sees the ground */
const SATS_IR = [
  { name: 'GOES‑East', layer: 'GOES-East_ABI_Band13_Clean_Infrared', lon: -75.2 },
  { name: 'GOES‑West', layer: 'GOES-West_ABI_Band13_Clean_Infrared', lon: -137.2 },
  { name: 'Himawari‑9', layer: 'Himawari_AHI_Band13_Clean_Infrared', lon: 140.7 }
];
const SATS_GEO = [
  { name: 'GOES‑East', layer: 'GOES-East_ABI_GeoColor', lon: -75.2 },
  { name: 'GOES‑West', layer: 'GOES-West_ABI_GeoColor', lon: -137.2 }
];
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
async function drawGeo(win, W, H, sats, times, set, maxL, mode, gen) {
  const L = levelFor(W / win.lonSpan, maxL), out = new ImageData(W, H), o = out.data, wgt = new Uint8Array(W * H), acc = new Float32Array(W * H);
  const cosLat = new Float32Array(H); for (let j = 0; j < H; j++) cosLat[j] = Math.cos((win.lat1 - (j + .5) / H * win.latSpan) * DEG);
  const cA = Math.cos(81 * DEG), cB = Math.cos(66 * DEG); let any = false;
  for (let si = 0; si < sats.length; si++) {
    const sat = sats[si], t = times && times[si]; if (!t) continue;
    const cv = await drawSimple(win, W, H, L, tt => tileURL(sat.layer, t, set, L, tt.r, tt.c, 'png'), gen, tt => Math.abs(wrap180(tt.lon0 + tt.T / 2 - sat.lon)) < 100 + tt.T / 2);
    if (!cv) return null;
    const px = cv.getContext('2d').getImageData(0, 0, W, H).data;
    const cosD = new Float32Array(W); for (let i = 0; i < W; i++) cosD[i] = Math.cos((win.lon0 + (i + .5) / W * win.lonSpan - sat.lon) * DEG);
    for (let j = 0, k = 0, idx = 0; j < H; j++) {
      const cl = cosLat[j];
      for (let i = 0; i < W; i++, k += 4, idx++) {
        if (px[k + 3] < 200) continue;
        if (mode === 'ir' ? px[k] < 8 : px[k] + px[k + 1] + px[k + 2] < 6) continue;
        // cross-fade between satellites, favouring the one that looks most straight down
        const ca = cl * cosD[i], fade = smooth(cA, cB, ca); if (fade <= 0) continue;
        const wt = fade * ca ** 16 + 1e-30, A = acc[idx], S = A + wt, f = wt / S;
        any = true; acc[idx] = S; const cov = Math.max(wgt[idx], Math.round(255 * fade)); wgt[idx] = cov;
        if (mode === 'ir') { o[k] += (px[k] - o[k]) * f; o[k + 1] = cov; o[k + 3] = 255; }
        else { for (let c = 0; c < 3; c++) o[k + c] += (px[k + c] - o[k + c]) * f; o[k + 3] = cov; }
      }
    }
  }
  if (!any) return null;
  const c = mkCanvas(W, H); c.getContext('2d').putImageData(out, 0, 0); return c;
}

/* Esri World Imagery (Web Mercator, 256 px) reprojected row by row into lat/lon */
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/';
async function drawEsri(win, W, H, gen) {
  let z = Math.max(2, Math.min(16, Math.round(Math.log2(W / win.lonSpan * 360 / 256))));
  const latTop = Math.min(85, win.lat1), latBot = Math.max(-85, win.lat1 - win.latSpan);
  let n, X, Yf, x0, x1, y0, y1;
  for (;;) {
    n = 2 ** z; X = lon => (lon + 180) / 360 * n;
    Yf = lat => { const s = Math.sin(Math.max(-85, Math.min(85, lat)) * DEG); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n; };
    x0 = Math.floor(X(win.lon0)); x1 = Math.floor(X(win.lon0 + win.lonSpan) - 1e-9); y0 = Math.floor(Yf(latTop)); y1 = Math.min(n - 1, Math.floor(Yf(latBot) - 1e-9));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 400 || z <= 2) break; z--;
  }
  const mosaic = mkCanvas((x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256), mx = mosaic.getContext('2d'), jobs = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++)
    jobs.push(getBitmap(ESRI + z + '/' + y + '/' + (((x % n) + n) % n), gen).then(bm => { if (bm) mx.drawImage(bm, (x - x0) * 256, (y - y0) * 256); }));
  await Promise.all(jobs);
  if (stale(gen)) return null;
  const c = mkCanvas(W, H), cx = c.getContext('2d');
  const sx = (X(win.lon0) - x0) * 256, sw = (X(win.lon0 + win.lonSpan) - X(win.lon0)) * 256;
  for (let j = 0; j < H; j++) {
    const lat = win.lat1 - (j + .5) / H * win.latSpan; if (lat > 85 || lat < -85) continue;
    cx.drawImage(mosaic, sx, (Yf(lat) - y0) * 256 - .5, sw, 1, 0, j, W, 1);
  }
  return c;
}

/* ---------- latest live image times ---------- */
const live = { ir: [], geo: [], ready: null };
async function latestTime(layer, set, L, lon, maxSteps) {
  const T = tileDeg(L), col = Math.floor((lon + 180) / T), row = Math.floor(90 / T);
  const base = Math.floor(Date.now() / 600000) * 600000;
  for (let k = 2; k <= maxSteps; k++) {
    const t = new Date(base - k * 600000).toISOString().slice(0, 19) + 'Z';
    if (await getBitmap(tileURL(layer, t, set, L, row, col, 'png'), null, true)) return t;
  }
  return null;
}
const ago = t => t.slice(11, 16) + ' UTC (' + Math.round((Date.now() - Date.parse(t)) / 60000) + ' min ago)';
async function refreshLive() {
  const [ir, geo] = await Promise.all([
    Promise.all(SATS_IR.map(s => latestTime(s.layer, '2km', 3, s.lon, 18))),
    Promise.all(SATS_GEO.map(s => latestTime(s.layer, '1km', 2, s.lon, 30)))
  ]);
  live.ir = ir; live.geo = geo;
  $('srcClouds').textContent = 'infrared ' + SATS_IR.map((s, i) => s.name + ' ' + (ir[i] ? ago(ir[i]) : 'unavailable')).join(' · ') +
    '; true colour (daytime) ' + SATS_GEO.map((s, i) => s.name + ' ' + (geo[i] ? ago(geo[i]) : 'unavailable')).join(' · ') + '. Europe, Africa and India use today’s VIIRS pass.';
  const [irC, geoC] = await Promise.all([
    drawGeo(GLOBAL, 4096, 2048, SATS_IR, ir, '2km', 5, 'ir', null),
    drawGeo(GLOBAL, 2048, 1024, SATS_GEO, geo, '1km', 6, 'rgb', null)
  ]);
  if (irC) setTex(tex.cloud, irC);
  if (geoC) setTex(tex.geo, geoC);
  forceDetail = true;
}

/* ---------- the sharp patch around the station ---------- */
let curWin = null, curL = 0, forceDetail = false, esriOn = true, geoOn = true, lastWinCheck = 0;
function dims(win, pxDegMax, cap) { const pd = Math.min(pxDegMax, cap / win.latSpan, cap / win.lonSpan); return { W: Math.max(64, Math.round(win.lonSpan * pd)), H: Math.max(64, Math.round(win.latSpan * pd)), pd }; }
function buildDetail(win, Lw, gen) {
  const run = (k, f) => f().then(c => { if (c && !stale(gen)) setDetail(k, c, win); }).catch(() => {});
  const ds = esriOn ? dims(win, 1e9, 4096) : dims(win, 228, 4096);
  const dV = dims(win, 455, 4096), dI = dims(win, 57, 2048), dG = dims(win, 114, 2048), dN = dims(win, 228, 2048);
  run('S', () => esriOn ? drawEsri(win, ds.W, ds.H, gen)
    : drawSimple(win, ds.W, ds.H, levelFor(ds.pd, 7), t => tileURL('BlueMarble_NextGeneration', 'default', '500m', levelFor(ds.pd, 7), t.r, t.c, 'jpeg'), gen));
  run('I', async () => drawGeo(win, dI.W, dI.H, SATS_IR, live.ir, '2km', 5, 'ir', gen));
  if (geoOn) run('G', async () => drawGeo(win, dG.W, dG.H, SATS_GEO, live.geo, '1km', 6, 'rgb', gen));
  run('V', () => drawViirs(win, dV.W, dV.H, gen));
  run('N', () => drawSimple(win, dN.W, dN.H, levelFor(dN.pd, 7), t => tileURL('VIIRS_Black_Marble', '2016-01-01', '500m', levelFor(dN.pd, 7), t.r, t.c, 'png'), gen));
  const pxKm = pd => 111.2 / pd;
  detailInfo = { span: win.latSpan, s: pxKm(ds.pd), i: Math.max(2, pxKm(dI.pd)), g: Math.max(1, pxKm(dG.pd)), v: Math.max(.25, pxKm(dV.pd)) };
  renderDetail();
}
let detailInfo = null;
function renderDetail() {
  const d = detailInfo; if (!d) return;
  $('srcDetail').textContent = `${d.span.toFixed(d.span < 10 ? 1 : 0)}° patch around the station: terrain ${fmtLen(d.s)}/px (${esriOn ? 'Esri World Imagery' : 'Blue Marble'}), infrared clouds ${fmtLen(d.i)}, true-colour clouds ${fmtLen(d.g)}, VIIRS ${fmtLen(d.v)}`;
}
function inside(w, lat, lon, mg) { const x = (((lon - w.lon0) % 360) + 360) % 360 / w.lonSpan, y = (w.lat1 - lat) / w.latSpan; return x > mg && x < 1 - mg && y > mg && y < 1 - mg; }
function checkWindow(s) {
  const ground = camKm * Math.cos(tilt) + s.h;
  const half = immersive ? 1500 : Math.min(2600, ground * Math.tan(camera.fov * DEG / 2) * Math.max(camera.aspect, 1) * 1.2 * (1 + 2.5 * Math.sin(tilt)));
  const halfDeg = half / 111.2;
  let L = 8; while (L > 4 && tileDeg(L) < halfDeg * 0.6) L--;
  const ah = issAt(new Date(Date.now() + 40000)) || s;
  if (curWin && L === curL && !forceDetail && inside(curWin, s.lat, s.lon, .18) && inside(curWin, ah.lat, ah.lon, .12)) return;
  forceDetail = false;
  const T = tileDeg(L), nLon = Math.min(8, Math.max(4, Math.ceil(4 / Math.max(Math.cos(ah.lat * DEG), .3))));
  const latC = (s.lat + ah.lat) / 2, lonC = s.lon + wrap180(ah.lon - s.lon) / 2;
  const nr = Math.ceil(180 / T - 1e-9);
  const r0 = Math.max(0, Math.min(nr - 4, Math.round((90 - latC) / T - 2)));
  const c0 = Math.round((lonC + 180) / T - nLon / 2);
  curWin = { lon0: -180 + c0 * T, lat1: 90 - r0 * T, lonSpan: nLon * T, latSpan: Math.min(4 * T, 180) }; curL = L;
  buildDetail(curWin, L, { k: 'D', n: ++gens.D });
}

/* ---------- immersion: extra-sharp Esri patches (focus around the station, city zoom at each stop) ---------- */
let focusWin = null;
function clearSharp() {
  gens.F++; gens.C++; focusWin = null; tour.cityPlace = null; tour.cityRes = null;
  for (const k of ['F', 'C']) setDetail(k, mkCanvas(1, 1), { lon0: 0, lat1: 0, lonSpan: 0, latSpan: 0 });
}
function checkFocus(s) {   // ~10° patch at ~300–350 m/px, led 50 s ahead of the station
  const ah = issAt(new Date(Date.now() + 50000)) || s, a2 = issAt(new Date(Date.now() + 30000)) || s;
  if (focusWin && inside(focusWin, s.lat, s.lon, .2) && inside(focusWin, a2.lat, a2.lon, .2)) return;
  const latSpan = 10, lonSpan = Math.min(25, 10 / Math.max(Math.cos(ah.lat * DEG), .4));
  const w = { lon0: ah.lon - lonSpan / 2, lat1: Math.min(89, ah.lat + latSpan / 2), lonSpan, latSpan };
  focusWin = w; const g = { k: 'F', n: ++gens.F }, dm = dims(w, 1e9, 4096);
  drawEsri(w, dm.W, dm.H, g).then(c => { if (c && !stale(g)) setDetail('F', c, w); }).catch(() => {});
}
function cityZoom(place) {   // ~1.2° patch at ~30–40 m/px around the target
  if (tour.cityPlace === place) return; tour.cityPlace = place;
  const v = place.v, lat = Math.asin(v.y) / DEG, lon = Math.atan2(-v.z, v.x) / DEG;
  const latSpan = 1.2, lonSpan = 1.2 / Math.max(Math.cos(lat * DEG), .3);
  const w = { lon0: lon - lonSpan / 2, lat1: lat + latSpan / 2, lonSpan, latSpan };
  const g = { k: 'C', n: ++gens.C }, dm = dims(w, 1e9, 4096);
  tour.cityRes = 111.2 / dm.pd;
  drawEsri(w, dm.W, dm.H, g).then(c => { if (c && !stale(g)) setDetail('C', c, w); }).catch(() => {});
}



/* ---------- HUD data (weather + place) ---------- */
const WMO = { 0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Rime fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Rain showers', 81: 'Rain showers', 82: 'Violent showers', 85: 'Snow showers', 86: 'Snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm, hail', 99: 'Thunderstorm, hail' };
const compass = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8];
let cur = null;
async function updateWeather() {
  if (!cur) return;
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${cur.lat.toFixed(2)}&longitude=${cur.lon.toFixed(2)}&current=temperature_2m,relative_humidity_2m,cloud_cover,weather_code,wind_speed_10m,wind_direction_10m,precipitation`;
    lastWx = (await (await fetch(u)).json()).current;
    renderWx();
  } catch (e) { $('wx').textContent = 'Weather service unreachable'; }
}
let lastWx = null;
function renderWx() {
  const c = lastWx; if (!c) return;
  const el = $('wx'); el.textContent = '';
  const b = document.createElement('b'); b.textContent = (WMO[c.weather_code] || 'Code ' + c.weather_code) + ', ' + fmtTemp(c.temperature_2m);
  const s = document.createElement('div'); s.className = 'sub num';
  s.textContent = `Cloud ${c.cloud_cover}% · wind ${fmtSpd(c.wind_speed_10m)} ${compass(c.wind_direction_10m)} · RH ${c.relative_humidity_2m}%` + (c.precipitation ? ` · ${fmtRain(c.precipitation)}` : '') + ` · model ${c.time.slice(11)} UTC`;
  el.append(b, s);
}
async function updatePlace() {
  if (!cur) return;
  try {
    const j = await (await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${cur.lat.toFixed(3)}&longitude=${cur.lon.toFixed(3)}&localityLanguage=en`)).json();
    let s = '';
    if (j.countryName) s = [j.city || j.locality, j.principalSubdivision, j.countryName].filter((v, i, a) => v && a.indexOf(v) === i).join(', ');
    else { const inf = (j.localityInfo && j.localityInfo.informative) || []; const w = inf.find(x => /ocean|sea|gulf|bay|strait|channel/i.test(x.name || '')); s = w ? w.name : (j.locality || 'Open ocean'); }
    $('place').textContent = s || 'Open ocean';
  } catch (e) { $('place').textContent = cur.lat.toFixed(1) + '°, ' + cur.lon.toFixed(1) + '°'; }
}

function updateTrack() {
  const now = Date.now(), past = [], fut = [];
  for (let t = -50 * 60; t <= 95 * 60; t += 20) { const s = issAt(new Date(now + t * 1000)); if (!s) continue; const v = ll2v(s.lat, s.lon, 1.0012); (t <= 0 ? past : fut).push(v); if (t === 0) fut.push(v); }
  for (const [ln, pts] of [[pastLine, past], [futLine, fut]]) { ln.geometry.dispose(); ln.geometry = new THREE.BufferGeometry().setFromPoints(pts); }
}
let eclipseNext = null;
function updateEclipse() {
  const now = Date.now(); const s0 = issAt(new Date(now)); if (!s0) return;
  const st0 = inShadow(s0.p.clone().normalize().multiplyScalar(s0.p.length()), sunAt(new Date(now)).v);
  eclipseNext = null;
  for (let t = 10; t <= 110 * 60; t += 10) { const d = new Date(now + t * 1000), s = issAt(d); if (!s) break; if (inShadow(s.p, sunAt(d).v) !== st0) { eclipseNext = { at: now + t * 1000, toShadow: !st0 }; break; } }
}


/* ---------- next stop computation ---------- */
const PASS_KM = 400;
function updateStops() {
  const now = Date.now(), th = Math.cos(PASS_KM / RE), best = new Map();
  for (let t = -90000; t <= 95 * 60000; t += 10000) {
    const s = issAt(new Date(now + t)); if (!s) break;
    const u = s.p.clone().normalize();
    for (let i = 0; i < PLACES.length; i++) {
      const c = u.dot(PLACES[i].v), b = best.get(i);
      if (c > th) { if (!b) best.set(i, { t: now + t, c, closed: false }); else if (!b.closed && c > b.c) { b.t = now + t; b.c = c; } }
      else if (b) b.closed = true;
    }
  }
  const list = [];
  for (const [i, b] of best) {
    if (b.t < now - 60000) continue;
    const s1 = issAt(new Date(b.t)), s2 = issAt(new Date(b.t + 1000)), up = s1.p.clone().normalize();
    const hd = s2.p.clone().sub(s1.p); hd.addScaledVector(up, -hd.dot(up)).normalize();
    const right = new THREE.Vector3().crossVectors(hd, up);
    const km = Math.acos(Math.min(1, b.c)) * RE, side = right.dot(PLACES[i].v) > 0 ? 'right' : 'left';
    const el = Math.asin(PLACES[i].v.dot(sunAt(new Date(b.t)).v)) / DEG;
    list.push({ place: PLACES[i], t: b.t, km, side, light: el > 0 ? 'in daylight' : el > -12 ? 'at twilight' : 'at night' });
  }
  stops = list.sort((a, b) => a.t - b.t);
}
const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function renderStops(now) {
  while (stops.length && stops[0].t < now - 45000) stops.shift();
  const n = stops[0];
  if (!n) { $('stopKind').textContent = 'Next stop'; $('stopName').textContent = 'Open ocean for the next 95 minutes'; $('stopWhere').textContent = ''; $('stopEta').textContent = ''; $('stopHow').textContent = ''; $('stopThen').textContent = ''; return; }
  const dt = n.t - now, passing = Math.abs(dt) < 45000;
  $('stopKind').textContent = passing ? 'Passing now' : 'Next stop';
  $('stopName').textContent = n.place.name;
  $('stopWhere').textContent = n.place.type + ' · ' + n.place.where;
  $('stopEta').textContent = passing ? 'Look ' + (n.km < 60 ? 'straight down' : n.side) : 'in ' + mmss(dt);
  $('stopHow').textContent = (n.km < 60 ? 'Passes almost directly below' : 'Passes ' + fmtLen(n.km) + ' to the ' + n.side + ' of the track') + ', ' + n.light;
  $('stopThen').textContent = stops.length > 1 ? 'Then: ' + stops.slice(1, 3).map(x => x.place.name + ' in ' + Math.max(1, Math.round((x.t - now) / 60000)) + ' min').join(' · ') : '';
}


/* ---------- music: public-domain recordings + music generated live in the browser ---------- */
const WC = 'https://upload.wikimedia.org/wikipedia/commons/';
const USAF = 'US Air Force Band', USMB = '“The President’s Own” US Marine Band';
const ORCH = [
  ['Mars, the Bringer of War', 'Holst · The Planets', USAF, 'transcoded/8/85/Holst-_mars.ogg/Holst-_mars.ogg.mp3'],
  ['Venus, the Bringer of Peace', 'Holst · The Planets', USAF, 'transcoded/4/4c/Holst-_venus.ogg/Holst-_venus.ogg.mp3'],
  ['Mercury, the Winged Messenger', 'Holst · The Planets', USAF, 'transcoded/8/89/Holst_The_Planets_Mercury.ogg/Holst_The_Planets_Mercury.ogg.mp3'],
  ['Jupiter, the Bringer of Jollity', 'Holst · The Planets', USAF, 'transcoded/e/e2/Holst_The_Planets_Jupiter.ogg/Holst_The_Planets_Jupiter.ogg.mp3'],
  ['Saturn, the Bringer of Old Age', 'Holst · The Planets', USMB, 'transcoded/5/5c/HOLST_%22The_Planets%2C_Op._32_5._Saturn%2C_the_Bringer_of_Old_Age%22_-_%22The_President%27s_Own%22_U.S._Marine_Band.opus/HOLST_%22The_Planets%2C_Op._32_5._Saturn%2C_the_Bringer_of_Old_Age%22_-_%22The_President%27s_Own%22_U.S._Marine_Band.opus.mp3'],
  ['Uranus, the Magician', 'Holst · The Planets', USAF, 'transcoded/9/97/Holst-_uranus.ogg/Holst-_uranus.ogg.mp3'],
  ['Neptune, the Mystic', 'Holst · The Planets', USMB, 'transcoded/c/c8/HOLST_%22The_Planets%2C_Op._32_7._Neptune%2C_the_Mystic%22_-_%22The_President%27s_Own%22_U.S._Marine_Band.opus/HOLST_%22The_Planets%2C_Op._32_7._Neptune%2C_the_Mystic%22_-_%22The_President%27s_Own%22_U.S._Marine_Band.opus.mp3'],
  ['The Blue Danube', 'Johann Strauss II', USMB, 'd/de/%22An_der_sch%C3%B6nen%2C_blauen_Donau%22%2C_performed_by_the_US_Marine_Band.mp3'],
  ['Clair de Lune', 'Debussy', 'US Air Force Band of Flight, Wright Brass', '6/63/Clair_de_Lune_-_Wright_Brass_-_United_States_Air_Force_Band_of_Flight.mp3']
].map(([t, w, by, u]) => ({ t, w, by, u: WC + u }));
const SIGNALS = [
  ['Saturn radio emissions', 'transcoded/d/de/Eerie_Sounds_of_Saturn%E2%80%99s_Radio_Emissions_%28PIA07966%29.wav/Eerie_Sounds_of_Saturn%E2%80%99s_Radio_Emissions_%28PIA07966%29.wav.mp3'],
  ['Saturn auroral radio hiss', 'transcoded/9/90/Saturn_sound2.ogg/Saturn_sound2.ogg.mp3'],
  ['Saturn kilometric radiation', 'transcoded/a/a0/Bizarre_Sounds_of_Saturn%E2%80%99s_Radio_Emissions_%28PIA07967%29.wav/Bizarre_Sounds_of_Saturn%E2%80%99s_Radio_Emissions_%28PIA07967%29.wav.mp3'],
  ['Saturn radio waves', 'transcoded/d/d4/Saturn_sound.ogg/Saturn_sound.ogg.mp3']
].map(([t, u]) => ({ t, u: WC + u }));
const CREDIT = {
  orch: 'Public-domain recordings by US military bands (works of the US government), streamed from Wikimedia Commons.',
  synth: 'Original music composed live in your browser as you listen. Nothing is downloaded.',
  deep: 'A generated drone with Cassini recordings of Saturn’s radio emissions (NASA/JPL/University of Iowa, public domain).'
};
const music = { ch: 'orch', playing: false, idx: 0, vol: 0.6, engine: null, sigTimer: 0 };
try { const s = JSON.parse(localStorage.getItem('issMusic') || '{}'); if (s.ch) music.ch = s.ch; if (s.vol != null) music.vol = s.vol; } catch (e) {}
const player = new Audio(); player.preload = 'none';
const sigPlayer = new Audio(); sigPlayer.preload = 'none';
let actx = null;
const mtof = m => 440 * 2 ** ((m - 69) / 12);

function makeEngine(mode) {
  actx = actx || new (window.AudioContext || window.webkitAudioContext)();
  const ac = actx; ac.resume();
  const t0 = ac.currentTime, out = ac.createGain();
  out.gain.setValueAtTime(0, t0); out.gain.linearRampToValueAtTime(music.vol * 0.8, t0 + 3);
  const comp = ac.createDynamicsCompressor(); out.connect(comp); comp.connect(ac.destination);
  const len = ac.sampleRate * 5, ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; }
  const verb = ac.createConvolver(); verb.buffer = ir; const wet = ac.createGain(); wet.gain.value = 0.7; verb.connect(wet); wet.connect(out);
  const dry = ac.createGain(); dry.gain.value = 0.45; dry.connect(out); dry.connect(verb);
  const delay = ac.createDelay(2); delay.delayTime.value = 0.49; const fb = ac.createGain(); fb.gain.value = 0.36; delay.connect(fb); fb.connect(delay); delay.connect(verb);
  const live = [];
  function osc(type, f, t, stop) { const o = ac.createOscillator(); o.type = type; o.frequency.value = f; o.start(t); if (stop) o.stop(stop); return o; }
  function pad(notes, t, dur, lvl) {
    for (const n of notes) for (const det of [-8, 8]) {
      const o = osc('sawtooth', mtof(n), t, t + dur + .2); o.detune.value = det;
      const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = .6;
      f.frequency.setValueAtTime(350, t); f.frequency.linearRampToValueAtTime(1300, t + dur * .5); f.frequency.linearRampToValueAtTime(450, t + dur);
      const g = ac.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + dur * .35); g.gain.linearRampToValueAtTime(0, t + dur + .1);
      o.connect(f); f.connect(g); g.connect(dry);
    }
  }
  function pluck(n, t, lvl) {
    const o = osc('triangle', mtof(n), t, t + 1.8), g = ac.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + .012); g.gain.exponentialRampToValueAtTime(.0001, t + 1.7);
    o.connect(g); g.connect(dry); g.connect(delay);
  }
  function bell(n, t, lvl) {
    const c = osc('sine', mtof(n), t, t + 5), m = osc('sine', mtof(n) * 3.5, t, t + 5), mg = ac.createGain(), g = ac.createGain();
    mg.gain.setValueAtTime(mtof(n) * 2, t); mg.gain.exponentialRampToValueAtTime(1, t + 3); m.connect(mg); mg.connect(c.frequency);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + 4.8);
    c.connect(g); g.connect(dry); g.connect(delay);
  }
  function bass(n, t, dur, lvl) {
    const o = osc('sine', mtof(n), t, t + dur + .3), g = ac.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + 1.2); g.gain.linearRampToValueAtTime(0, t + dur + .2);
    o.connect(g); g.connect(out);
  }
  let next = t0 + .3, bar = 0;
  const CH = [[50, 57, 60, 64, 65], [46, 53, 57, 62, 65], [43, 50, 57, 58, 62], [45, 52, 57, 61, 64]];
  const NAMES = ['Dm9', 'B♭maj7', 'Gm9', 'A7sus'];
  const BELLS = [74, 76, 77, 81, 84, 86, 88, 89];
  if (mode === 'deep') {
    for (const [n, type, lvl] of [[38, 'sine', .22], [45, 'triangle', .06], [50.07, 'sine', .07]]) {
      const o = osc(type, mtof(n), t0), f = ac.createBiquadFilter(), g = ac.createGain(), lfo = osc('sine', .03 + Math.random() * .04, t0), lg = ac.createGain();
      f.type = 'lowpass'; f.frequency.value = 500; lg.gain.value = 250; lfo.connect(lg); lg.connect(f.frequency);
      g.gain.value = lvl; o.connect(f); f.connect(g); g.connect(dry); live.push(o, lfo);
    }
    const nb = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate), nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const ns = ac.createBufferSource(); ns.buffer = nb; ns.loop = true; const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 3; bp.frequency.value = 700;
    const sweep = osc('sine', .05, t0), sg = ac.createGain(); sg.gain.value = 450; sweep.connect(sg); sg.connect(bp.frequency);
    const ng = ac.createGain(); ng.gain.value = .05; ns.connect(bp); bp.connect(ng); ng.connect(verb); ns.start(t0); live.push(ns, sweep);
  }
  const timer = setInterval(() => {
    while (next < ac.currentTime + 2.5) {
      if (mode === 'synth') {
        const ch = CH[bar % 4], dur = 8;
        pad(ch.slice(1), next, dur, .028); bass(ch[0] - 12, next, dur, .2);
        for (let s = 0; s < 16; s++) if (Math.random() < (s % 4 === 0 ? .8 : .45)) pluck(ch[1 + Math.floor(Math.random() * 4)] + (Math.random() < .5 ? 12 : 24), next + s * .5, .07);
        if (Math.random() < .35) bell(BELLS[Math.floor(Math.random() * BELLS.length)], next + 4 * Math.floor(Math.random() * 2), .05);
        music.now = 'Generating · ' + NAMES[bar % 4] + ' · 120 bpm';
        next += dur; bar++;
      } else {
        if (Math.random() < .55) bell([62, 69, 74, 76, 81, 86][Math.floor(Math.random() * 6)], next, .035);
        next += 4 + Math.random() * 6;
      }
    }
  }, 500);
  return {
    stop() {
      clearInterval(timer); const t = ac.currentTime;
      out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t); out.gain.linearRampToValueAtTime(0, t + 1.2);
      setTimeout(() => { for (const n of live) try { n.stop(); } catch (e) {} out.disconnect(); }, 1500);
    },
    setVol(v) { out.gain.setTargetAtTime(v * 0.8, ac.currentTime, .2); }
  };
}

function scheduleSignal(delay) {
  clearTimeout(music.sigTimer);
  music.sigTimer = setTimeout(() => {
    if (!music.playing || music.ch !== 'deep') return;
    const s = SIGNALS[Math.floor(Math.random() * SIGNALS.length)];
    sigPlayer.src = s.u; sigPlayer.volume = Math.min(1, music.vol * .9); sigPlayer.play().catch(() => {});
    music.now = 'Incoming: ' + s.t + ' (Cassini)'; renderMusic();
  }, delay);
}
sigPlayer.addEventListener('ended', () => { music.now = 'Drifting · next signal soon'; renderMusic(); scheduleSignal(25000 + Math.random() * 35000); });

function stopMusic() {
  player.pause(); sigPlayer.pause(); clearTimeout(music.sigTimer);
  if (music.engine) { music.engine.stop(); music.engine = null; }
}
function playTrack(i) {
  music.idx = (i + ORCH.length) % ORCH.length; const tr = ORCH[music.idx];
  player.src = tr.u; player.volume = music.vol; player.play().catch(() => { music.now = 'Could not start playback'; renderMusic(); });
  music.now = tr.t;
}
function startMusic() {
  stopMusic(); music.playing = true;
  if (music.ch === 'orch') playTrack(music.idx);
  else { music.engine = makeEngine(music.ch); music.now = music.ch === 'deep' ? 'Drifting · listening for Saturn' : 'Generating…'; if (music.ch === 'deep') scheduleSignal(8000); }
  renderMusic();
}
function pauseMusic() { music.playing = false; stopMusic(); renderMusic(); }
player.addEventListener('ended', () => { if (music.playing && music.ch === 'orch') { playTrack(music.idx + 1); renderMusic(); } });
player.addEventListener('error', () => { if (music.playing && music.ch === 'orch') { music.now = 'Track unavailable, skipping'; renderMusic(); setTimeout(() => { playTrack(music.idx + 1); renderMusic(); }, 1500); } });
const ICON = {
  play: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>',
  next: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M6 6l8.5 6L6 18zm10 0h2v12h-2z"/></svg>'
};
function renderMusic() {
  $('mPlay').innerHTML = music.playing ? ICON.pause : ICON.play; $('mPlay').setAttribute('aria-label', music.playing ? 'Pause music' : 'Play music');
  $('mNext').disabled = music.ch !== 'orch';
  const tr = ORCH[music.idx];
  if (music.ch === 'orch') { $('mNow').textContent = music.playing ? (music.now || tr.t) : 'Paused · ' + tr.t; $('mBy').textContent = tr.w + ' · ' + tr.by; }
  else { $('mNow').textContent = music.playing ? (music.now || '') : 'Paused'; $('mBy').textContent = music.ch === 'deep' ? 'Generated drone + NASA recordings' : 'Generative ambient synth'; }
  $('mCredit').textContent = CREDIT[music.ch];
}
function saveMusic() { try { localStorage.setItem('issMusic', JSON.stringify({ ch: music.ch, vol: music.vol })); } catch (e) {} }
$('mNext').innerHTML = ICON.next;
$('mCh').value = music.ch; $('mVol').value = Math.round(music.vol * 100);
$('mCh').addEventListener('change', e => { music.ch = e.target.value; music.now = ''; saveMusic(); if (music.playing) startMusic(); else renderMusic(); });
$('mPlay').addEventListener('click', () => music.playing ? pauseMusic() : startMusic());
$('mNext').addEventListener('click', () => { if (music.ch === 'orch') { if (music.playing) playTrack(music.idx + 1); else music.idx = (music.idx + 1) % ORCH.length; renderMusic(); } });
$('mVol').addEventListener('input', e => { music.vol = e.target.value / 100; player.volume = music.vol; sigPlayer.volume = Math.min(1, music.vol * .9); if (music.engine) music.engine.setVol(music.vol); saveMusic(); });
setInterval(() => { if (music.playing && music.ch === 'synth') $('mNow').textContent = music.now; }, 1000);
renderMusic();

/* ---------- controls ---------- */
const lerpLog = (a, b, t) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * t);
let camKm = 0, sizeFrac = 0, headingUp = true, az = 0, tilt = 0, cloudsOn = true;
function readZoom() { camKm = lerpLog(0.1, 30000, $('zoom').value / 1000); $('zoomv').textContent = fmtLen(camKm); }
function readSize() { sizeFrac = lerpLog(1, 50000, $('size').value / 1000); const e = sizeFrac; $('sizev').textContent = e < 1.05 ? '×1 (true scale)' : '×' + (e < 100 ? e.toFixed(e < 10 ? 1 : 0) : Math.round(e / (e < 1000 ? 10 : 100)) * (e < 1000 ? 10 : 100)); }
$('zoom').addEventListener('input', readZoom); $('size').addEventListener('input', readSize); readZoom(); readSize();
const toggle = (id, fn) => $(id).addEventListener('click', () => { const b = $(id), v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', v); fn(v); });
toggle('bHead', v => { headingUp = v; $('bHead').textContent = v ? 'Heading up' : 'North up'; });
toggle('bClouds', v => { cloudsOn = v; earthMat.uniforms.cloudsOn.value = v ? 1 : 0; });
toggle('bGeo', v => { geoOn = v; earthMat.uniforms.geoOn.value = v ? 1 : 0; if (v) forceDetail = true; });
toggle('bEsri', v => { esriOn = v; forceDetail = true; });
let trackOn = true, immersive = false, exitTimer = 0;
toggle('bTrack', v => { trackOn = v; pastLine.visible = futLine.visible = v && !immersive; });
function showExit() { const b = $('exitImm'); b.classList.add('show'); clearTimeout(exitTimer); exitTimer = setTimeout(() => b.classList.remove('show'), 2500); }
function setImmersive(v) {
  if (v === immersive) return;
  immersive = v; document.body.classList.toggle('imm', v);
  if (v) tourEnter(); else tourExit();
  pastLine.visible = futLine.visible = trackOn && !v; nadir.visible = !v;
  if (v) { showExit(); try { const r = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
  else if (document.fullscreenElement) { try { document.exitFullscreen().catch(() => {}); } catch (e) {} }
}
$('bImm').addEventListener('click', () => setImmersive(true));
$('exitImm').addEventListener('click', () => setImmersive(false));
addEventListener('keydown', e => {
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === 'i' || e.key === 'I') setImmersive(!immersive);
  else if (e.key === 'Escape' && immersive) setImmersive(false);
  else if (e.key === 'm' || e.key === 'M') $('mPlay').click();
});
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && immersive) setImmersive(false); });
addEventListener('pointermove', () => { if (immersive) showExit(); });
addEventListener('pointerdown', () => { if (immersive) showExit(); });
toggle('bAur', v => { aurOn.value = v ? 1 : 0; });
toggle('bLight', v => { earthMat.uniforms.lightOn.value = v ? 1 : 0; });
const unitLabel = () => { $('bUnits').textContent = imperial ? 'Units: imperial' : 'Units: metric'; $('bUnits').setAttribute('aria-pressed', imperial); };
unitLabel();
function applyQuality() {
  const Q = QUALITY[quality]; $('bQual').textContent = 'Quality: ' + Q.label;
  bloom.enabled = Q.bloom; apN.value = Q.ap[0]; lightN.value = Q.ap[1]; skyN.value = Q.sky[0]; resize();
}
$('bQual').addEventListener('click', () => { const k = Object.keys(QUALITY); quality = k[(k.indexOf(quality) + 1) % k.length]; try { localStorage.setItem('issQuality', quality); } catch (e) {} applyQuality(); });
applyQuality();
$('bUnits').addEventListener('click', () => { imperial = !imperial; try { localStorage.setItem('issUnits', imperial ? 'imperial' : 'metric'); } catch (e) {} unitLabel(); readZoom(); renderWx(); renderDetail(); });
const resetView = () => { az = 0; tilt = 0; };
$('bTop').addEventListener('click', resetView);
$('bTrue').addEventListener('click', () => { $('size').value = 0; readSize(); $('zoom').value = 99; readZoom(); });
const cv = $('c'); const ptrs = new Map(); let pinch0 = 0, zoom0 = 0;
cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); zoom0 = +$('zoom').value; } });
cv.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId); if (!p) return;
  if (ptrs.size === 1) { az -= (e.clientX - p.x) * 0.005; tilt = Math.min(1.35, Math.max(0, tilt + (e.clientY - p.y) * 0.005)); }
  p.x = e.clientX; p.y = e.clientY;
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); $('zoom').value = Math.max(0, Math.min(1000, zoom0 - Math.log(d / pinch0) * 300)); readZoom(); }
});
const up = e => ptrs.delete(e.pointerId); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { e.preventDefault(); $('zoom').value = Math.max(0, Math.min(1000, +$('zoom').value + e.deltaY * 0.4)); readZoom(); }, { passive: false });
cv.addEventListener('dblclick', resetView);


/* ---------- immersion: automatic world tour ----------
   Cruise: true-scale station from 8–16 km, 3/4 view looking down, slow 360° orbit.
   Arrival: camera swings behind the station toward the next city or landmark and keeps it framed,
   while a sci-fi scanner locks on to it. */
const scanMat = new THREE.ShaderMaterial({
  uniforms: { uT: uTime, uFade: { value: 0 }, uScan: { value: 0 } },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  vertexShader: `#include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec2 vUv;
    void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `#include <common>
    #include <logdepthbuf_pars_fragment>
    uniform float uT,uFade,uScan; varying vec2 vUv;
    void main(){
      #include <logdepthbuf_fragment>
      vec2 p=vUv*2.-1.; float r=length(p); if(r>1.) discard;
      float a=atan(p.y,p.x);
      float outer=smoothstep(.025,0.,abs(r-.97));
      float ticks=step(.88,r)*step(r,.95)*step(.8,fract(a/6.2832*72.));
      float dash=smoothstep(.012,0.,abs(r-.8))*step(.5,fract(a/6.2832*16.+uT*.08));
      float rings=smoothstep(.03,0.,abs(fract(r*3.-uT*.5)-.5)-.44)*(1.-r)*(1.-uScan*.6);
      float sw=mod(a-uT*1.8,6.2832); float sweep=pow(max(0.,1.-sw/1.4),3.)*smoothstep(1.,.2,r)*.9;
      vec2 g=abs(fract(p*7.)-.5); float grid=smoothstep(.47,.5,max(g.x,g.y))*(1.-r)*.45;
      float cross=(smoothstep(.01,0.,abs(p.x))+smoothstep(.01,0.,abs(p.y)))*step(r,.3)*step(.12,r);
      float core=smoothstep(.06,0.,r)*(.6+.4*sin(uT*6.));
      float fill=uScan*smoothstep(1.,.0,r)*.12;
      float v=outer*.9+ticks*.7+dash*.8+rings*.55+sweep+grid+cross*.8+core+fill;
      gl_FragColor=vec4(vec3(.35,.95,1.)*v*uFade,1.);
    }`
});
const scanMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), scanMat);
scanMesh.visible = false; world.add(scanMesh);
const SCAN_KM = 45, SCAN_SECS = 12;
const tour = { O: null, look: new THREE.Vector3(), up: null, mode: null, modeStart: 0, fb: null, fov: 40, az: 0, target: null, scanStart: 0, wx: null, fade: 0, prevMusic: null, lastText: 0 };
const pad2 = n => String(Math.floor(n)).padStart(2, '0');

function tourEnter() {
  tour.O = null; tour.target = null; tour.fade = 0; tour.az = Math.random() * 6.28; tour.mode = 'orbit'; tour.modeStart = Date.now(); tour.fb = null;
  tour.prevMusic = { ch: music.ch, playing: music.playing };
  music.ch = 'synth'; $('mCh').value = 'synth'; startMusic();
}
function tourExit() {
  clearSharp();
  scanMesh.visible = false; $('scan').classList.remove('on');
  const p = tour.prevMusic; if (!p) return;
  music.ch = p.ch; $('mCh').value = p.ch;
  if (p.playing) startMusic(); else pauseMusic();
  tour.prevMusic = null;
}

const CAMS = { orbit: { dur: 45, label: 'ORBIT CAM' }, top: { dur: 35, label: 'OVERHEAD CAM' }, flyby: { dur: 38, label: 'FLYBY CAM' }, cupola: { dur: 50, label: 'CUPOLA CAM' } };
const CAM_ORDER = ['orbit', 'top', 'flyby', 'cupola'];
const CUT_CAMS = ['flyby', 'cupola'];   // cameras not tied to the outside orbit: cut through black
function dipBlack() {   // quick cinematic cut through black
  const f = $('fade'); f.style.transition = 'none'; f.style.opacity = '1'; void f.offsetWidth;
  f.style.transition = 'opacity .7s ease-out'; f.style.opacity = '0';
}
function setCam(mode, now) {
  const wasCut = CUT_CAMS.includes(tour.mode);
  tour.mode = mode; tour.modeStart = now; tour.fb = null;
  if (wasCut || CUT_CAMS.includes(mode)) { dipBlack(); tour.O = null; tour.cup = null; }
}
function tourCamera(s, dt, now) {
  const d = (12 + 4 * Math.sin(now / 1000 / 53)) / RE;   // 8–16 km (5–10 mi)
  tour.az += dt * 2 * Math.PI / 110;                      // one full turn every ~2 minutes
  const side = new THREE.Vector3().crossVectors(X, Y);
  const a = tour.az + az;                                 // dragging still nudges the orbit
  const h = X.clone().multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a));
  // arrival: the next stop is close and above the station's horizon
  const ns = stops[0], arriving = ns && ns.t - now < 110000 && ns.t - now > -45000 && ns.place.v.clone().sub(s.p).dot(Y) < 0 && ns.place.v.dot(Y) > 0.94;
  if (arriving) {
    if (tour.mode === 'flyby') setCam('orbit', now);   // the Cupola stays: you look at the target through the windows
    if (!tour.target || tour.target.place !== ns.place) { tour.target = ns; tour.scanStart = now; tour.wx = null; fetchTargetWx(ns); cityZoom(ns.place); } else tour.target = ns;
  } else {
    if (tour.target && tour.fade < .02) tour.target = null;
    if (!tour.mode) { tour.mode = 'orbit'; tour.modeStart = now; }
    if ((now - tour.modeStart) / 1000 > CAMS[tour.mode].dur) setCam(CAM_ORDER[(CAM_ORDER.indexOf(tour.mode) + 1) % CAM_ORDER.length], now);
  }
  tour.fade += ((arriving ? 1 : 0) - tour.fade) * (1 - Math.exp(-dt / .8));
  tour.fov = 40;

  // cupola: inside the dome looking down and out; the head drifts, and turns toward a target on arrival
  if (tour.mode === 'cupola') {
    iss.updateMatrixWorld(true);
    const qW = cupola.getWorldQuaternion(new THREE.Quaternion()), pos = cupola.localToWorld(new THREE.Vector3(0, .5, 0));
    let yaw = now / 1000 * 2 * Math.PI / 90 + az, pitch = .45 + .2 * Math.sin(now / 1000 / 11) + tilt * .6;
    if (arriving) {
      const ld = ns.place.v.clone().sub(pos).normalize().applyQuaternion(qW.clone().invert());
      yaw = Math.atan2(ld.z, ld.x); pitch = Math.min(1.1, Math.acos(Math.max(-1, Math.min(1, -ld.y))));
    }
    if (!tour.cup) tour.cup = { yaw, pitch };
    const kk = 1 - Math.exp(-dt / (arriving ? 1.2 : 3));
    tour.cup.yaw += wrap180((yaw - tour.cup.yaw) / DEG) * DEG * kk; tour.cup.pitch += (pitch - tour.cup.pitch) * kk;
    const p = tour.cup.pitch, y = tour.cup.yaw;
    const dir = new THREE.Vector3(Math.sin(p) * Math.cos(y), -Math.cos(p), Math.sin(p) * Math.sin(y)).applyQuaternion(qW);
    camera.position.copy(pos);
    const cu = X.clone().addScaledVector(dir, -X.dot(dir)); if (cu.length() < .05) cu.copy(Z);
    camera.up.copy(cu.normalize()); camera.lookAt(pos.clone().add(dir));
    camera.near = .03 / (RE * 1000); tour.fov = 80; tour.O = null;
    return arriving;
  }
  tour.cup = null;
  // flyby: a fixed point in space 8–16 km off the station's path; the station streaks past
  if (!arriving && tour.mode === 'flyby') {
    if (!tour.fb || now > tour.fb.end) {
      const T = 6500 + Math.random() * 2500, f1 = issAt(new Date(now + T)), f2 = issAt(new Date(now + T + 1000));
      const y = f1.p.clone().normalize(), vel = f2.p.clone().sub(f1.p); vel.addScaledVector(y, -vel.dot(y)).normalize();
      const sv = new THREE.Vector3().crossVectors(vel, y), sgn = Math.random() < .5 ? -1 : 1;
      tour.fbN = (tour.fbN || 0) + 1;
      const vert = (tour.fbN % 2 ? 1 : -1) * (2 + Math.random() * 3);           // alternate just above / just below the path
      tour.fb = { P: f1.p.clone().addScaledVector(sv, sgn * (8 + Math.random() * 8) / RE).addScaledVector(y, vert / RE), end: now + T + 5000 };
      if (tour.fbN > 1 && tour.fbStarted) dipBlack();
      tour.fbStarted = true;
    }
    camera.position.copy(tour.fb.P);
    const dv = s.p.clone().sub(camera.position), dk = dv.length() * RE;
    tour.fov = Math.max(5, Math.min(40, 0.6 / dk / DEG));                    // telephoto tracking: zooms out as it nears
    const vd = dv.normalize(), cu = Y.clone().addScaledVector(vd, -Y.dot(vd));
    camera.up.copy(cu.normalize()); camera.lookAt(s.p);
    camera.near = Math.max(1e-7, dk / RE * 0.02);
    tour.O = null;
    return arriving;
  }
  tour.fbStarted = false;

  let Ot, Lt = new THREE.Vector3(), upHint = Y.clone();
  if (arriving) {
    const u = ns.place.v.clone().sub(s.p).normalize();
    const up = Y.clone().addScaledVector(u, -Y.dot(u)); if (up.length() < .1) up.copy(X); up.normalize();
    const sd = new THREE.Vector3().crossVectors(u, up).normalize();
    Ot = u.clone().multiplyScalar(-d).addScaledVector(up, .3 * d).addScaledVector(sd, .22 * d);
    Lt = u.clone().multiplyScalar(3 * d);
  } else if (tour.mode === 'top') {
    const hf = X.clone().multiplyScalar(Math.cos(az)).addScaledVector(side, Math.sin(az));   // fixed: direction of travel at the top (drag still turns it)
    Ot = Y.clone().multiplyScalar(d).addScaledVector(hf, -.02 * d);          // straight down, no pan
    upHint = hf;
  } else {
    const tl = 0.96;                                                         // ~35° below horizontal: horizon just in frame
    Ot = Y.clone().multiplyScalar(Math.cos(tl) * d).addScaledVector(h, -Math.sin(tl) * d);
  }
  // smooth glide between framings
  const k = 1 - Math.exp(-dt / 2.2);
  if (!tour.O) { tour.O = Ot.clone(); tour.look.copy(Lt); tour.up = upHint.clone(); }
  tour.O.lerp(Ot, k).setLength(d); tour.look.lerp(Lt, k); tour.up.lerp(upHint, k).normalize();
  camera.position.copy(s.p).add(tour.O);
  const tgt = s.p.clone().add(tour.look), vd = tgt.clone().sub(camera.position).normalize();
  const cu = tour.up.clone().addScaledVector(vd, -tour.up.dot(vd)); if (cu.length() < .05) cu.copy(X);
  camera.up.copy(cu.normalize()); camera.lookAt(tgt);
  camera.near = d * 0.02;
  return arriving;
}

async function fetchTargetWx(ns) {
  try {
    const v = ns.place.v, lat = Math.asin(v.y) / DEG, lon = Math.atan2(-v.z, v.x) / DEG;
    const c = (await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m,weather_code,cloud_cover`)).json()).current;
    if (tour.target && tour.target.place === ns.place) tour.wx = c;
  } catch (e) {}
}

function tourHud(s, now) {
  const t = tour.target, box = $('scan');
  scanMesh.visible = !!t && tour.fade > .01; scanMat.uniforms.uFade.value = tour.fade;
  if (!t) { box.classList.remove('on'); return tourTicker(s, now); }
  const v = t.place.v;
  scanMesh.position.copy(v).multiplyScalar(1.0006); scanMesh.lookAt(v.clone().multiplyScalar(2)); scanMesh.scale.setScalar(SCAN_KM / RE);
  const prog = Math.min(1, (now - tour.scanStart) / 1000 / SCAN_SECS); scanMat.uniforms.uScan.value = prog;
  const sp = scanMesh.position.clone().project(camera);
  const facing = camera.position.clone().sub(scanMesh.position).dot(v) > 0;
  if (!facing || Math.abs(sp.x) > 1.1 || Math.abs(sp.y) > 1.1 || sp.z > 1) { box.classList.remove('on'); return tourTicker(s, now); }
  box.classList.add('on'); box.style.opacity = tour.fade.toFixed(2);
  const x = (sp.x + 1) / 2 * innerWidth, y = (1 - sp.y) / 2 * innerHeight;
  box.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  box.classList.toggle('flip', x > innerWidth - 380);
  box.classList.toggle('locked', now - tour.scanStart > 900);
  if (now - tour.lastText < 120) return tourTicker(s, now);
  tour.lastText = now;
  const lat = Math.asin(v.y) / DEG, lon = Math.atan2(-v.z, v.x) / DEG;
  const range = v.clone().sub(s.p).length() * RE;
  const sunEl = Math.asin(v.dot(sunDir)) / DEG;
  const lst = (12 + wrap180(lon - sunAt(new Date(now)).lon) / 15 + 24) % 24;
  const dtp = (t.t - now) / 1000, tp = (dtp >= 0 ? 'T−' : 'T+') + pad2(Math.abs(dtp) / 60) + ':' + pad2(Math.abs(dtp) % 60);
  const bar = '▮'.repeat(Math.round(prog * 16)) + '▯'.repeat(16 - Math.round(prog * 16));
  const wx = tour.wx ? fmtTemp(tour.wx.temperature_2m) + ' · ' + (WMO[tour.wx.weather_code] || 'code ' + tour.wx.weather_code).toUpperCase() + ' · CLOUD ' + tour.wx.cloud_cover + '%' : 'SAMPLING…';
  const lines = [
    prog < 1 ? '▸ TARGET ACQUIRED' : '▸ SCAN COMPLETE',
    t.place.name.toUpperCase(),
    (t.place.type + ' · ' + t.place.where).toUpperCase(),
    'LAT ' + fmtLat(lat) + '  LON ' + fmtLon(lon),
    'RANGE ' + fmtLen(range).toUpperCase() + '  ·  CLOSEST ' + tp,
    'SCAN ' + bar + ' ' + String(Math.round(prog * 100)).padStart(3) + '%'
  ];
  if (prog >= 1) lines.push('SURFACE ' + wx, 'SOLAR TIME ' + pad2(lst) + ':' + pad2(lst % 1 * 60) + ' · ' + (sunEl > 0 ? 'DAYLIGHT' : sunEl > -12 ? 'TWILIGHT' : 'NIGHT'), tour.cityRes ? 'IMAGERY ' + fmtLen(tour.cityRes).toUpperCase() + '/PX · ZOOM LOCKED' : '');
  // typewriter reveal
  let budget = Math.floor((now - tour.scanStart) / 1000 * 90);
  const els = $('scanBox').children;
  for (let i = 0; i < els.length; i++) {
    const L = lines[i] || '';
    els[i].textContent = budget > 0 ? L.slice(0, budget) : '';
    budget -= L.length;
  }
  tourTicker(s, now);
}
function tourTicker(s, now) {
  const n = stops[0], el = $('ticker');
  if (tour.target && tour.fade > .5) { el.textContent = 'SCANNING · ' + tour.target.place.name.toUpperCase(); return; }
  const cam = CAMS[tour.mode] ? CAMS[tour.mode].label + ' · ' : '';
  el.textContent = n ? cam + 'EN ROUTE · NEXT TARGET ' + n.place.name.toUpperCase() + ' · T−' + pad2((n.t - now) / 60000) + ':' + pad2((n.t - now) / 1000 % 60) + ' · ' + fmtSpd(s.spd * 3600).toUpperCase()
    : cam + 'EN ROUTE · OPEN OCEAN';
}

/* ---------- frame loop ---------- */
const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), M = new THREE.Matrix4();
let lastHud = 0, lastTs = 0, lastFocus = 0;
const fmtLat = v => Math.abs(v).toFixed(2) + '°' + (v >= 0 ? 'N' : 'S'), fmtLon = v => Math.abs(v).toFixed(2) + '°' + (v >= 0 ? 'E' : 'W');
function frame(ts) {
  requestAnimationFrame(frame);
  const now = new Date();
  const s = issAt(now); if (!s) return; cur = s;
  const s2 = issAt(new Date(now.getTime() + 1000));
  const sn = sunAt(now); sunDir.copy(sn.v);
  const mn = moonAt(now); moonDir.copy(mn.v); moonMesh.position.copy(mn.v).multiplyScalar(mn.dist / RE);
  const moonFrac = (1 - sunDir.dot(moonDir)) / 2; earthMat.uniforms.moonPhase.value = moonFrac;
  { const U = earthMat.uniforms, sz = (u, img) => u.value.set(img.width || 1, img.height || 1);
    sz(U.tsCloud, tex.cloud.image); sz(U.tsGeo, tex.geo.image); sz(U.sI, DL.I.tex.image); sz(U.sG, DL.G.tex.image); }
  uTime.value = (performance.now() / 1000) % 1000;

  // station frame
  Y.copy(s.p).normalize();
  X.copy(s2.p).sub(s.p); X.addScaledVector(Y, -X.dot(Y)).normalize();
  Z.crossVectors(X, Y);
  M.makeBasis(X, Y, Z); iss.quaternion.setFromRotationMatrix(M); iss.position.copy(s.p);

  const dt = Math.min(.1, Math.max(0, (ts - lastTs) / 1000)); lastTs = ts;
  // camera
  const dist = camKm / RE;
  if (!immersive) {
  const heading = headingUp ? X.clone() : new THREE.Vector3(0, 1, 0).addScaledVector(Y, -Y.y).normalize();
  const side = new THREE.Vector3().crossVectors(heading, Y);
  const h = heading.clone().multiplyScalar(Math.cos(az)).addScaledVector(side, Math.sin(az));
  const dir = Y.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(h, -Math.sin(tilt));
  camera.position.copy(s.p).addScaledVector(dir, dist);
  camera.up.copy(h.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(Y, Math.sin(tilt)));
  camera.lookAt(s.p);
  camera.near = Math.max(dist * 0.02, 1e-8);
  }
  else tourCamera(s, dt, now.getTime());
  camera.fov = immersive ? tour.fov : 50; camera.updateProjectionMatrix();
  { const altKm = (camera.position.length() - 1) * RE; earthMat.uniforms.cloudDetail.value = Math.min(1, Math.max(0, (5000 - altKm) / 3500)); }

  // station scale (exaggerated so it stays visible)
  iss.scale.setScalar((immersive ? 1 : sizeFrac) / (RE * 1000));   // sizeFrac = exaggeration factor, 1 = true size

  // solar arrays track the sun (rotation about the truss axis)
  const sl = sunDir.clone().applyQuaternion(iss.quaternion.clone().invert());
  const ang = Math.atan2(-sl.x, sl.y); sarjPort.rotation.z = sarjStbd.rotation.z = ang;
  // NASA model: alpha turns each wing's long axis square to the sun, then beta tilts the wing face onto it
  const half = t => { t = Math.atan2(Math.sin(t), Math.cos(t)); return Math.abs(t) > Math.PI / 2 ? t - Math.sign(t) * Math.PI : t; };
  for (const a of nasa.alpha) a.j.quaternion.setFromAxisAngle(a.axis, half(Math.atan2(sl.y, sl.x) + Math.PI / 2 - a.a0)).multiply(a.q0);
  if (nasa.beta.length) {
    iss.updateMatrixWorld(true);
    const pq = new THREE.Quaternion(), sp = new THREE.Vector3(), c = new THREE.Vector3();
    for (const b of nasa.beta) {
      b.j.parent.getWorldQuaternion(pq); sp.copy(sunDir).applyQuaternion(pq.invert());   // sun in the gimbal's parent frame
      sp.addScaledVector(b.L, -sp.dot(b.L)); if (sp.lengthSq() < 1e-8) continue; sp.normalize();
      const ang = Math.atan2(c.crossVectors(b.n, sp).dot(b.L), b.n.dot(sp));
      b.j.quaternion.setFromAxisAngle(b.L, half(ang)).multiply(b.q0);
    }
  }
  if (nasa.root) { const show = !(immersive && tour.mode === 'cupola'); if (nasa.cupola) nasa.cupola.visible = show; for (const o of nasa.nearCupola) o.visible = show; }

  // lighting
  const shadow = inShadow(s.p, sunDir);
  // physically based: the sun's irradiance (same scale as the atmosphere shader), Earth's reflected light from below
  { const k = iss.scale.x, Q = QUALITY[quality], day = Math.max(0, Y.dot(sunDir));
    sun.intensity = shadow ? 0 : SUN_E.value;
    sun.position.copy(s.p).addScaledVector(sunDir, 150 * k); sun.target.position.copy(s.p);
    sun.castShadow = Q.shadow > 0 && !shadow;
    if (sun.castShadow) {
      if (sun.shadow.mapSize.x !== Q.shadow) { sun.shadow.mapSize.set(Q.shadow, Q.shadow); sun.shadow.map?.dispose(); sun.shadow.map = null; }
      const c = sun.shadow.camera; c.left = c.bottom = -62 * k; c.right = c.top = 62 * k; c.near = 50 * k; c.far = 260 * k; c.updateProjectionMatrix();
      sun.shadow.normalBias = 0.12 * k;
    }
    earthshine.position.copy(s.p).addScaledVector(Y, -150 * k); earthshine.target.position.copy(s.p);
    earthshine.intensity = 0.02 + 0.5 * day;
    scene.environmentIntensity = 0.03 + 1.2 * day; }
  { const a = nadirPos.array, g = Y.clone().multiplyScalar(1.0005); a.set([s.p.x, s.p.y, s.p.z, g.x, g.y, g.z]); nadirPos.needsUpdate = true; nadir.geometry.computeBoundingSphere(); }
  // next-stop marker: a pulsing ring of constant screen size, plus a label
  const ns = stops[0], lab = $('stopLabel');
  if (ns && !immersive) {
    stopMarker.visible = true; stopMarker.position.copy(ns.place.v).multiplyScalar(1.0008); stopMarker.lookAt(ns.place.v.clone().multiplyScalar(2));
    const cd = camera.position.distanceTo(stopMarker.position); stopMarker.scale.setScalar(cd * 0.012 * (1 + 0.25 * Math.sin(ts / 260)));
    stopMarker.material.opacity = .55 + .35 * Math.sin(ts / 260);
    const facing = camera.position.clone().sub(stopMarker.position).dot(ns.place.v) > 0;
    const sp = stopMarker.position.clone().project(camera);
    if (facing && Math.abs(sp.x) < 1 && Math.abs(sp.y) < 1 && sp.z < 1) { lab.style.display = 'block'; lab.textContent = ns.place.name; lab.style.left = (sp.x + 1) / 2 * innerWidth + 'px'; lab.style.top = (1 - sp.y) / 2 * innerHeight + 'px'; }
    else lab.style.display = 'none';
  } else { stopMarker.visible = false; lab.style.display = 'none'; }

  // texture uploads, throttled
  if (ts - lastWinCheck > 1000) { lastWinCheck = ts; checkWindow(s); }

  // HUD
  if (ts - lastHud > 250) {
    lastHud = ts;
    $('utc').textContent = now.toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
    $('pos').textContent = fmtLat(s.lat) + '  ' + fmtLon(s.lon);
    $('alt').textContent = fmtAlt(s.h);
    $('spd').textContent = fmtSpd(s.spd * 3600);
    const el = Math.asin(Math.max(-1, Math.min(1, Y.dot(sunDir)))) / DEG;
    let lst = (12 + (((s.lon - sn.lon) % 360 + 540) % 360 - 180) / 15 + 24) % 24;
    const lstS = String(Math.floor(lst)).padStart(2, '0') + ':' + String(Math.floor(lst % 1 * 60)).padStart(2, '0');
    $('ground').textContent = (el > 0 ? 'Daylight' : el > -6 ? 'Civil twilight' : el > -18 ? 'Twilight' : 'Night') + ' · sun ' + el.toFixed(0) + '° · solar time ' + lstS;
    let t = shadow ? 'In Earth’s shadow' : 'Sunlit';
    if (eclipseNext) { const m = Math.max(0, (eclipseNext.at - now) / 1000); t += ' · ' + (eclipseNext.toShadow ? 'sunset' : 'sunrise') + ' in ' + Math.floor(m / 60) + ':' + String(Math.floor(m % 60)).padStart(2, '0'); if (m <= 0) updateEclipse(); }
    $('sunlit').textContent = t;
    renderStops(now.getTime());
    const wax = ((mn.lam - sn.lam) % 360 + 360) % 360 < 180;
    const pn = moonFrac < .03 ? 'New moon' : moonFrac > .97 ? 'Full moon' : Math.abs(moonFrac - .5) < .03 ? (wax ? 'First quarter' : 'Last quarter') : (wax ? 'Waxing ' : 'Waning ') + (moonFrac < .5 ? 'crescent' : 'gibbous');
    const mUp = Math.asin(Math.max(-1, Math.min(1, Y.dot(moonDir)))) / DEG;
    $('moon').textContent = pn + ', ' + Math.round(moonFrac * 100) + '% lit · ' + (mUp > 0 ? 'up' : 'below the horizon') + ' at the ground below';
  }
  if (immersive) { tourHud(s, now.getTime()); if (ts - lastFocus > 1000) { lastFocus = ts; checkFocus(s); } } else { scanMesh.visible = false; tour.fade = 0; }
  // floating origin: shift the world so the station sits at (0,0,0) for this render, then put it back
  camE.value.copy(camera.position);
  world.position.copy(s.p).negate(); camera.position.sub(s.p);
  scene.updateMatrixWorld(true);
  composer.render();
  world.position.set(0, 0, 0); camera.position.add(s.p); camera.updateMatrixWorld(); scene.updateMatrixWorld(true);
}

/* ---------- start ---------- */
updateTrack(); updateEclipse();
requestAnimationFrame(frame);
loadTLE();
setTimeout(() => { updatePlace(); updateWeather(); }, 300);
setInterval(updateTrack, 20000);
updateStops(); setInterval(updateStops, 15000);
setInterval(updatePlace, 30000);
setInterval(updateWeather, 120000);
setInterval(loadTLE, 6 * 3600000);
loadAurora(); setInterval(loadAurora, 15 * 60000);
$('srcViirs').textContent = ymd(new Date()) + ', earlier day where today is missing';
(async () => {
  const bm = await drawSimple(GLOBAL, 4096, 2048, 3, t => tileURL('BlueMarble_NextGeneration', 'default', '500m', 3, t.r, t.c, 'jpeg'), null);
  setTex(tex.day, bm);
  await refreshLive();
  setTex(tex.night, await drawSimple(GLOBAL, 4096, 2048, 3, t => tileURL('VIIRS_Black_Marble', '2016-01-01', '500m', 3, t.r, t.c, 'png'), null));
  const v = await drawViirs(GLOBAL, 4096, 2048, null); if (v) setTex(tex.viirs, v);
  setInterval(refreshLive, 10 * 60000);
})();
}
