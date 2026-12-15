/* The Cupola interior, modelled in metres after the real module (ESA/Thales Alenia Space).
 * Frame: origin on the hatch plane where it meets Node 3, +y toward Node 3 (zenith), the dome hangs below (-y).
 * Dimensions: 80 cm round top window, six trapezoidal side windows, ~2.9 m across at the base.
 * Everything is procedural: geometry plus canvas-made textures (paint, labels, laptop screens). */
import * as THREE from 'three';

const LAYER = 2;   // interior parts are also drawn into the cube map used for the window reflections

export function buildCupola(maxAniso) {
  const g = new THREE.Group();
  const meshes = [];
  const add = (geo, mat, parent = g, opts = {}) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = opts.cast !== false; m.receiveShadow = true; m.layers.enable(LAYER);
    parent.add(m); meshes.push(m); return m;
  };

  /* ---------- textures ---------- */
  const canvas = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; };
  const ctex = (c, srgb = true, rep = 1) => {
    const t = new THREE.CanvasTexture(c); t.anisotropy = maxAniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); return t;
  };
  const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  // painted aluminium: off-white with faint scuffs and handling marks
  const paintC = canvas(512, 512, (x, w, h) => {
    x.fillStyle = '#e6e2d8'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) { const v = 200 + rnd() * 40 | 0; x.fillStyle = `rgba(${v},${v - 4},${v - 12},.10)`; x.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 1 + rnd() * 3); }
    for (let i = 0; i < 40; i++) { x.strokeStyle = `rgba(90,85,75,${.03 + rnd() * .05})`; x.lineWidth = 1 + rnd() * 5; x.beginPath(); const a = rnd() * w, b = rnd() * h; x.moveTo(a, b); x.quadraticCurveTo(a + rnd() * 60 - 30, b + rnd() * 60 - 30, a + rnd() * 90 - 45, b + rnd() * 90 - 45); x.stroke(); }
  });
  const paintR = canvas(256, 256, (x, w, h) => {
    x.fillStyle = '#9a9a9a'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { const v = 120 + rnd() * 90 | 0; x.fillStyle = `rgba(${v},${v},${v},.25)`; x.beginPath(); x.arc(rnd() * w, rnd() * h, 1 + rnd() * 6, 0, 7); x.fill(); }
  });
  // window glass: mostly clean with faint smudges (roughness) — fingerprints and wiped patches catch the light
  const smudgeC = canvas(256, 256, (x, w, h) => {
    x.fillStyle = '#060606'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 26; i++) { const r = 8 + rnd() * 30, a = rnd() * w, b = rnd() * h, gr = x.createRadialGradient(a, b, 0, a, b, r); gr.addColorStop(0, `rgba(150,150,150,${.15 + rnd() * .3})`); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(a - r, b - r, 2 * r, 2 * r); }
    for (let i = 0; i < 6; i++) { x.strokeStyle = 'rgba(120,120,120,.18)'; x.lineWidth = 6 + rnd() * 10; x.beginPath(); x.arc(rnd() * w, rnd() * h, 30 + rnd() * 50, rnd() * 3, rnd() * 3 + 1.5); x.stroke(); }
  });
  const label = (lines, bg = '#f4f1e6', fg = '#1b1b1b', w = 256, h = 96) => ctex(canvas(w, h, (x) => {
    x.fillStyle = bg; x.fillRect(0, 0, w, h); x.strokeStyle = fg; x.lineWidth = 3; x.strokeRect(4, 4, w - 8, h - 8);
    x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
    lines.forEach((t, i) => { x.font = (i ? '500 18px' : '700 30px') + ' Helvetica, Arial, sans-serif'; x.fillText(t, w / 2, h / 2 + (i - (lines.length - 1) / 2) * 30); });
  }));
  const barcodeC = canvas(128, 48, (x, w, h) => {
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.fillStyle = '#111';
    for (let p = 8; p < w - 8;) { const bw = 1 + (rnd() * 3 | 0); if (rnd() > .45) x.fillRect(p, 5, bw, h - 18); p += bw + 1; }
    x.font = '10px monospace'; x.fillText('SEG33116120-301', 10, h - 4);
  });
  // laptop screens: the Robotic Workstation shows arm camera views and joint data
  const screenC = (kind) => canvas(512, 320, (x, w, h) => {
    x.fillStyle = '#0b1622'; x.fillRect(0, 0, w, h);
    if (kind === 0) {
      for (let k = 0; k < 4; k++) {   // four camera views in a grid
        const ox = (k % 2) * w / 2 + 6, oy = (k > 1 ? h / 2 : 26) + 4, cw = w / 2 - 12, ch = h / 2 - 34;
        const gr = x.createLinearGradient(0, oy, 0, oy + ch); gr.addColorStop(0, '#0d1d33'); gr.addColorStop(.55, '#3b5f86'); gr.addColorStop(1, '#a9b9c6');
        x.fillStyle = k === 2 ? '#202326' : gr; x.fillRect(ox, oy, cw, ch);
        x.strokeStyle = 'rgba(220,230,235,.8)'; x.lineWidth = 2; x.beginPath(); x.moveTo(ox + cw / 2 - 14, oy + ch / 2); x.lineTo(ox + cw / 2 + 14, oy + ch / 2); x.moveTo(ox + cw / 2, oy + ch / 2 - 14); x.lineTo(ox + cw / 2, oy + ch / 2 + 14); x.stroke();
        if (k === 2) { x.fillStyle = '#d9d6cc'; x.fillRect(ox + 40, oy + 30, cw - 80, 26); x.fillRect(ox + cw / 2 - 8, oy + 30, 16, ch - 40); }
        x.fillStyle = '#d6f0ff'; x.font = '12px monospace'; x.fillText(['CAM LEE', 'CAM BOOM A', 'CAM EE', 'CAM CP9'][k], ox + 6, oy + 14);
      }
      x.fillStyle = '#2c4a66'; x.fillRect(0, 0, w, 22); x.fillStyle = '#e7f3ff'; x.font = 'bold 13px sans-serif'; x.fillText('SSRMS  ·  RWS DISPLAY 1', 10, 15);
    } else {
      x.fillStyle = '#2c4a66'; x.fillRect(0, 0, w, 22); x.fillStyle = '#e7f3ff'; x.font = 'bold 13px sans-serif'; x.fillText('ROBOTICS DOUG  ·  JOINT ANGLES', 10, 15);
      x.font = '14px monospace';
      ['SHOULDER ROLL', 'SHOULDER YAW', 'SHOULDER PITCH', 'ELBOW PITCH', 'WRIST PITCH', 'WRIST YAW', 'WRIST ROLL'].forEach((t, i) => {
        x.fillStyle = '#9fc6e6'; x.fillText(t, 16, 52 + i * 34); x.fillStyle = '#e8ffe8'; x.fillText(((i * 47.3) % 180 - 90).toFixed(1) + '°', 200, 52 + i * 34);
        x.fillStyle = '#1d3346'; x.fillRect(280, 40 + i * 34, 210, 14); x.fillStyle = i === 3 ? '#e2b13c' : '#4fd08a'; x.fillRect(280, 40 + i * 34, 30 + (i * 61) % 170, 14);
      });
      // a wireframe arm sketch
      x.strokeStyle = '#d6f0ff'; x.lineWidth = 3; x.beginPath(); x.moveTo(330, 300); x.lineTo(380, 280); x.lineTo(450, 292); x.lineTo(480, 270); x.stroke();
    }
  });
  const dcpC = canvas(256, 128, (x, w, h) => {   // Display & Control Panel faceplate
    x.fillStyle = '#5b5f63'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#e8e8e2'; x.font = 'bold 11px sans-serif'; x.fillText('DCP  ·  RWS', 10, 16);
    for (let i = 0; i < 10; i++) { const cx = 20 + i * 23; x.fillStyle = '#2a2c2e'; x.fillRect(cx - 7, 40, 14, 22); x.fillStyle = '#d0d3d6'; x.fillRect(cx - 2, 33, 4, 14); x.fillStyle = '#e8e8e2'; x.font = '8px sans-serif'; x.fillText('S' + (i + 1), cx - 6, 74); }
    for (let i = 0; i < 8; i++) { x.fillStyle = i % 3 ? '#2fd36a' : '#f2b233'; x.beginPath(); x.arc(24 + i * 28, 100, 5, 0, 7); x.fill(); }
  });

  /* ---------- materials ---------- */
  const paintMap = ctex(paintC, true, 2), paintRough = ctex(paintR, false, 2);
  const struct = new THREE.MeshStandardMaterial({ color: 0xffffff, map: paintMap, roughness: .62, roughnessMap: paintRough, metalness: .02, envMapIntensity: .6 });
  const frameM = new THREE.MeshStandardMaterial({ color: 0x6b7077, roughness: .36, metalness: .75, envMapIntensity: .8 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: .45, metalness: .6, envMapIntensity: .6 });
  const sealM = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: .85, metalness: 0 });
  const boltM = new THREE.MeshStandardMaterial({ color: 0xc5c9cf, roughness: .28, metalness: .92 });
  const railM = new THREE.MeshStandardMaterial({ color: 0x9fb3cb, roughness: .33, metalness: .65 });
  const velcroM = new THREE.MeshStandardMaterial({ color: 0xd8cfb9, roughness: 1, metalness: 0 });
  const blackM = new THREE.MeshStandardMaterial({ color: 0x18191c, roughness: .5, metalness: .1 });
  const rubberM = new THREE.MeshStandardMaterial({ color: 0x101012, roughness: .9 });
  const cableM = new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: .7 });
  const bungeeM = new THREE.MeshStandardMaterial({ color: 0x2f5fa8, roughness: .8 });
  const foamM = new THREE.MeshStandardMaterial({ color: 0x6d7378, roughness: .95 });
  const lensGlassM = new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: .05, metalness: .2, envMapIntensity: 1.5 });
  const lampM = new THREE.MeshStandardMaterial({ color: 0xf0eee8, emissive: 0xfff2dd, emissiveIntensity: .4, roughness: .4 });
  const decal = (tex, rough = .55) => new THREE.MeshStandardMaterial({ map: tex, roughness: rough, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

  /* ---------- geometry helpers ---------- */
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const hex = (r, y, rot = Math.PI / 6) => Array.from({ length: 6 }, (_, k) => V(r * Math.cos(k * Math.PI / 3 + rot), y, r * Math.sin(k * Math.PI / 3 + rot)));
  const INSIDE = V(0, -0.6, 0);
  // a local frame for a planar polygon: u along its first edge, n pointing into the Cupola
  function frameOf(q) {
    const c = q.reduce((s, v) => s.add(v), V(0, 0, 0)).multiplyScalar(1 / q.length);
    const u = q[1].clone().sub(q[0]).normalize();
    const n = q[1].clone().sub(q[0]).cross(q[q.length - 1].clone().sub(q[0])).normalize();
    if (n.dot(INSIDE.clone().sub(c)) < 0) n.negate();
    const v = n.clone().cross(u);
    const m = new THREE.Matrix4().makeBasis(u, v, n).setPosition(c);
    return { c, u, v, n, m, to2: p => { const d = p.clone().sub(c); return new THREE.Vector2(d.dot(u), d.dot(v)); } };
  }
  // offset a convex 2D polygon inward by d
  function inset(pts, d) {
    const n = pts.length, area = pts.reduce((s, p, i) => s + p.x * pts[(i + 1) % n].y - pts[(i + 1) % n].x * p.y, 0), sg = Math.sign(area);
    const lines = pts.map((p, i) => { const q = pts[(i + 1) % n], e = q.clone().sub(p).normalize(), nn = new THREE.Vector2(-e.y, e.x).multiplyScalar(sg); return { p: p.clone().addScaledVector(nn, d), e }; });
    return lines.map((L, i) => { const P = lines[(i + n - 1) % n], den = P.e.x * L.e.y - P.e.y * L.e.x, t = ((L.p.x - P.p.x) * L.e.y - (L.p.y - P.p.y) * L.e.x) / den; return P.p.clone().addScaledVector(P.e, t); });
  }
  // extruded slab of `outer` minus `hole` (both 2D, in frame f), from z0 to z0+depth along the inward normal
  function slab(f, outer, hole, z0, depth, mat, bevel = 0) {
    const s = new THREE.Shape(outer);
    if (hole) s.holes.push(Array.isArray(hole) ? new THREE.Path(hole.slice().reverse()) : hole);
    const geo = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 48 });
    geo.translate(0, 0, z0); geo.applyMatrix4(f.m); return add(geo, mat);
  }
  const circlePath = (r, n = 64) => { const p = new THREE.Path(); p.absarc(0, 0, r, 0, Math.PI * 2, true); return p; };
  // bolts on a ring or along a polygon outline (instanced: hundreds of them, one draw call)
  const boltGeo = new THREE.CylinderGeometry(.0075, .0075, .008, 8).rotateX(Math.PI / 2);
  const boltSpots = [];
  const boltsAlong = (f, pts2, z, step) => {
    for (let i = 0; i < pts2.length; i++) {
      const a = pts2[i], b = pts2[(i + 1) % pts2.length], L = a.distanceTo(b), n = Math.max(1, Math.round(L / step));
      for (let k = 0; k < n; k++) { const p = a.clone().lerp(b, (k + .5) / n); boltSpots.push(V(p.x, p.y, z).applyMatrix4(f.m)); }
    }
  };
  const boltsRing = (f, r, z, n) => { for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2; boltSpots.push(V(r * Math.cos(a), r * Math.sin(a), z).applyMatrix4(f.m)); } };
  const boltNormals = [];

  /* ---------- the dome ---------- */
  const RB = 1.40, YB = -0.10;          // base ring (inside of the flange)
  const RW = 1.13, YW = -0.62;          // lower edge of the window band
  const RT = 0.64, YT = -1.32;          // top window panel
  const B = hex(RB, YB), W = hex(RW, YW), T = hex(RT, YT);
  const glassPanes = [];

  // top window: 80 cm clear aperture
  {
    const f = frameOf(T.slice().reverse());
    const outer = T.slice().reverse().map(f.to2);
    slab(f, outer, circlePath(.47), -.037, .035, struct);   // ends 2 mm short of the frame: no coplanar faces
    slab(f, (() => { const s = []; for (let k = 0; k < 64; k++) { const a = k / 64 * Math.PI * 2; s.push(new THREE.Vector2(.5 * Math.cos(a), .5 * Math.sin(a))); } return s; })(), circlePath(.41), .004, .051, frameM, .004);
    slab(f, (() => { const s = []; for (let k = 0; k < 64; k++) { const a = k / 64 * Math.PI * 2; s.push(new THREE.Vector2(.415 * Math.cos(a), .415 * Math.sin(a))); } return s; })(), circlePath(.4), .01, .02, sealM);
    boltsRing(f, .455, .058, 36); for (let k = 0; k < 36; k++) boltNormals.push(f.n);
    glassPanes.push({ f, shape: (() => { const s = new THREE.Shape(); s.absarc(0, 0, .405, 0, Math.PI * 2); return s; })(), name: 'W7' });
  }
  // six trapezoidal side windows
  for (let k = 0; k < 6; k++) {
    const q = [W[k], W[(k + 1) % 6], T[(k + 1) % 6], T[k]];
    const f = frameOf(q), o = q.map(f.to2);
    const win = inset(o, .085), frO = inset(o, .06), frI = inset(o, .105), sealI = inset(o, .115);
    slab(f, o, win, -.037, .035, struct);
    slab(f, frO, frI, .004, .046, frameM, .004);
    slab(f, frI, sealI, .006, .018, sealM);
    const nb = boltSpots.length; boltsAlong(f, inset(o, .073), .052, .075); for (let i = nb; i < boltSpots.length; i++) boltNormals.push(f.n);
    glassPanes.push({ f, shape: new THREE.Shape(inset(o, .11)), name: 'W' + (k + 1) });
    // shutter crank on the lower strut of each window: gearbox, crank arm and knob
    const mid = o[0].clone().lerp(o[1], .5), up = o[3].clone().lerp(o[2], .5).sub(mid).normalize();
    const gp = mid.clone().addScaledVector(up, .03).add(new THREE.Vector2(.22, 0));
    const box = new THREE.BoxGeometry(.09, .06, .045); box.translate(gp.x, gp.y, .025); box.applyMatrix4(f.m); add(box, darkM);
    const arm = new THREE.BoxGeometry(.012, .075, .01); arm.translate(gp.x, gp.y + .03, .055); arm.applyMatrix4(f.m); add(arm, boltM);
    const knob = new THREE.CylinderGeometry(.011, .011, .035, 12).rotateX(Math.PI / 2); knob.translate(gp.x, gp.y + .065, .075); knob.applyMatrix4(f.m); add(knob, blackM);
    // window number label and a velcro patch on the strut
    const lab = new THREE.PlaneGeometry(.075, .028); lab.translate(mid.x - .22, mid.y + .03, .001); lab.applyMatrix4(f.m);
    add(lab, decal(label(['W' + (k + 1)], '#f2efe4', '#1d1d1d', 128, 48)), g, { cast: false });
    if (k % 2 === 0) { const vp = new THREE.PlaneGeometry(.05, .035); vp.translate(mid.x, mid.y + .02, .001); vp.applyMatrix4(f.m); add(vp, velcroM, g, { cast: false }); }
  }
  // flange: six sloped panels from the base ring down to the window band
  for (let k = 0; k < 6; k++) {
    const q = [B[k], B[(k + 1) % 6], W[(k + 1) % 6], W[k]];
    const f = frameOf(q);
    slab(f, q.map(f.to2), null, -.04, .04, struct);
    // closeout panel seams and a stowage strap
    const sg = new THREE.BoxGeometry(.006, .32, .004); const c2 = f.to2(q[0].clone().lerp(q[1], .5).lerp(q[2].clone().lerp(q[3], .5), .5));
    sg.translate(c2.x, c2.y, .002); sg.applyMatrix4(f.m); add(sg, darkM, g, { cast: false });
    if (k === 1 || k === 4) {   // grey foam stowage pouch with a blue bungee
      const pg = new THREE.BoxGeometry(.32, .2, .05); pg.translate(c2.x + .3, c2.y, .03); pg.applyMatrix4(f.m); add(pg, foamM);
      const bg = new THREE.BoxGeometry(.36, .012, .008); bg.translate(c2.x + .3, c2.y, .058); bg.applyMatrix4(f.m); add(bg, bungeeM);
    }
    if (k === 3) { const bc = new THREE.PlaneGeometry(.09, .034); bc.translate(c2.x - .25, c2.y + .1, .001); bc.applyMatrix4(f.m); add(bc, decal(ctex(barcodeC)), g, { cast: false }); }
  }
  // struts between the side windows: inward ribs along each window-band edge
  for (let k = 0; k < 6; k++) {
    const a = W[k], b = T[k], d = b.clone().sub(a), L = d.length();
    const rib = new THREE.BoxGeometry(.05, L * .92, .035); const m = new THREE.Mesh(rib, struct);
    const inward = a.clone().lerp(b, .5); inward.y = 0; inward.normalize().multiplyScalar(-.03);
    m.position.copy(a.clone().lerp(b, .5)).add(inward); m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
    m.castShadow = m.receiveShadow = true; m.layers.enable(LAYER); g.add(m); meshes.push(m);
  }
  // base: the round wall up into Node 3, the hatch ring (CBM) and its bolt circle
  {
    const wall = new THREE.CylinderGeometry(RB + .03, RB + .03, .85, 72, 1, true); wall.translate(0, YB + .425, 0);
    add(wall, new THREE.MeshStandardMaterial({ color: 0xffffff, map: paintMap, roughness: .65, metalness: .02, side: THREE.BackSide, envMapIntensity: .5 }));
    const coll = new THREE.Shape(); coll.absarc(0, 0, RB + .035, 0, Math.PI * 2, false); coll.holes.push(new THREE.Path(B.map(v => new THREE.Vector2(v.x, v.z))));
    const cg = new THREE.ShapeGeometry(coll, 72); cg.rotateX(Math.PI / 2); cg.translate(0, YB, 0); add(cg, struct);
    for (const [y, r, t] of [[0, RB - .02, .05], [.18, RB, .03]]) { const h = new THREE.TorusGeometry(r, t, 12, 96); h.rotateX(Math.PI / 2); h.translate(0, y, 0); add(h, frameM); }
    for (let k = 0; k < 48; k++) { const a = k / 48 * Math.PI * 2; boltSpots.push(V((RB - .02) * Math.cos(a), -.05, (RB - .02) * Math.sin(a))); boltNormals.push(V(0, 1, 0)); }
    // cable run around the base, a few loose cable loops
    const ring = new THREE.CatmullRomCurve3(Array.from({ length: 24 }, (_, k) => { const a = k / 24 * Math.PI * 2; return V((RB - .05) * Math.cos(a), .06 + .015 * Math.sin(a * 5), (RB - .05) * Math.sin(a)); }), true);
    add(new THREE.TubeGeometry(ring, 200, .012, 8, true), cableM);
    for (const a0 of [.6, 2.4, 4.3]) {
      const pts = [0, .25, .5, .75, 1].map(t => { const a = a0 + t * .5, r = RB - .07 - Math.sin(t * Math.PI) * .25; return V(r * Math.cos(a), .05 - Math.sin(t * Math.PI) * .35, r * Math.sin(a)); });
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, .007, 6), cableM);
    }
  }
  // bolts (instanced)
  {
    const inst = new THREE.InstancedMesh(boltGeo, boltM, boltSpots.length), q = new THREE.Quaternion(), M = new THREE.Matrix4(), one = V(1, 1, 1);
    boltSpots.forEach((p, i) => { q.setFromUnitVectors(V(0, 0, 1), boltNormals[i]); M.compose(p, q, one); inst.setMatrixAt(i, M); });
    inst.castShadow = false; inst.receiveShadow = true; inst.layers.enable(LAYER); g.add(inst); meshes.push(inst);
  }
  // handrails: a bar on two stand-offs, the way ISS handrails are built
  function handrail(a, b, n, off = .055) {
    const a1 = a.clone().addScaledVector(n, off), b1 = b.clone().addScaledVector(n, off);
    const path = new THREE.CurvePath(); path.add(new THREE.LineCurve3(a, a1)); path.add(new THREE.LineCurve3(a1, b1)); path.add(new THREE.LineCurve3(b1, b));
    add(new THREE.TubeGeometry(path, 24, .0125, 10), railM);
    for (const p of [a, b]) { const foot = new THREE.CylinderGeometry(.022, .022, .012, 12); const m = add(foot, railM); m.position.copy(p); m.quaternion.setFromUnitVectors(V(0, 1, 0), n); }
  }
  for (let k = 0; k < 6; k += 1) {   // one along the top of each flange panel, just below the base ring
    const a = B[k].clone().lerp(W[k], .55), b = B[(k + 1) % 6].clone().lerp(W[(k + 1) % 6], .55);
    const f = frameOf([B[k], B[(k + 1) % 6], W[(k + 1) % 6], W[k]]);
    handrail(a.clone().lerp(b, .28).addScaledVector(f.n, .002), a.clone().lerp(b, .72).addScaledVector(f.n, .002), f.n);
  }
  for (const k of [0, 3]) {   // two curved grab rails around the top window ring
    const f = frameOf(T.slice().reverse()), pts = [];
    for (let i = 0; i <= 16; i++) { const a = (k * 60 + 20 + i * 5) * Math.PI / 180; pts.push(V(.53 * Math.cos(a), .53 * Math.sin(a), .07).applyMatrix4(f.m)); }
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, .011, 8), railM);
  }

  /* ---------- Robotic Workstation: two laptops on arms, the DCP and the hand controllers ---------- */
  {
    const rws = new THREE.Group(); g.add(rws);
    const ang = Math.PI * 7 / 6;                 // faces the flange panel at this azimuth
    const R = RB - .2, base = V(R * Math.cos(ang), -.18, R * Math.sin(ang));
    rws.position.copy(base); rws.lookAt(V(0, -.18, 0)); rws.rotateX(.35);
    // DCP box
    const dcp = new THREE.BoxGeometry(.42, .2, .1); add(dcp, darkM, rws).position.set(0, -.02, 0);
    const face = new THREE.PlaneGeometry(.4, .19); add(face, new THREE.MeshStandardMaterial({ map: ctex(dcpC), roughness: .55, metalness: .3, emissive: 0xffffff, emissiveMap: ctex(dcpC), emissiveIntensity: .03 }), rws, { cast: false }).position.set(0, -.02, .051);
    // hand controllers: translational (left, a T-handle) and rotational (right, a pistol grip)
    for (const [x, rot] of [[-.33, 0], [.33, 1]]) {
      add(new THREE.BoxGeometry(.13, .07, .13), darkM, rws).position.set(x, -.06, .04);
      const stem = add(new THREE.CylinderGeometry(.012, .012, .07, 10), boltM, rws); stem.position.set(x, -.0, .05);
      const grip = add(rot ? new THREE.CapsuleGeometry(.022, .08, 4, 10) : new THREE.BoxGeometry(.11, .025, .03), rubberM, rws);
      grip.position.set(x, .05, .06); if (rot) grip.rotation.x = .5;
    }
    // laptops on articulated arms (one either side), screens angled toward the operator
    [[-.36, 0], [.36, 1]].forEach(([x, kind]) => {
      const arm = add(new THREE.CylinderGeometry(.012, .012, .28, 8), boltM, rws); arm.position.set(x, .12, -.02); arm.rotation.z = x > 0 ? -.3 : .3;
      const lap = new THREE.Group(); lap.position.set(x * 1.35, .28, .02); lap.rotation.y = -x * .9; lap.rotation.x = -.15; rws.add(lap);
      add(new THREE.BoxGeometry(.34, .02, .24), blackM, lap).position.set(0, 0, .12);                     // base (keyboard deck)
      const lid = new THREE.Group(); lid.rotation.x = -1.75; lap.add(lid);
      add(new THREE.BoxGeometry(.34, .225, .012), blackM, lid).position.set(0, .112, 0);
      const st = ctex(screenC(kind));
      add(new THREE.PlaneGeometry(.31, .195), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: st, emissiveIntensity: .55, roughness: .15, metalness: 0 }), lid, { cast: false }).position.set(0, .115, .0065);
      const keys = new THREE.PlaneGeometry(.29, .1); keys.rotateX(-Math.PI / 2);
      add(keys, new THREE.MeshStandardMaterial({ color: 0x0f0f11, roughness: .7 }), lap, { cast: false }).position.set(0, .011, .09);
    });
    const tag = new THREE.PlaneGeometry(.12, .045); add(tag, decal(label(['RWS', 'CUPOLA'], '#f2efe4')), rws, { cast: false }).position.set(0, -.14, .051);
  }

  /* ---------- a camera kit, tethered near a window ---------- */
  {
    const cam = new THREE.Group(); g.add(cam);
    cam.position.set(.42, -.82, .38); cam.lookAt(V(.9, -1.5, .9));
    add(new THREE.BoxGeometry(.15, .11, .08), blackM, cam);                                              // body
    add(new THREE.BoxGeometry(.05, .12, .085), blackM, cam).position.set(-.06, -.01, 0);                 // grip
    add(new THREE.BoxGeometry(.06, .035, .05), blackM, cam).position.set(.01, .07, 0);                   // prism hump
    const lens = add(new THREE.CylinderGeometry(.045, .05, .24, 32), blackM, cam); lens.rotation.x = Math.PI / 2; lens.position.set(.01, -.005, .16);
    const ring = add(new THREE.CylinderGeometry(.051, .051, .05, 32), rubberM, cam); ring.rotation.x = Math.PI / 2; ring.position.set(.01, -.005, .2);
    const front = add(new THREE.CircleGeometry(.04, 32), lensGlassM, cam, { cast: false }); front.position.set(.01, -.005, .281);
    const hood = add(new THREE.CylinderGeometry(.06, .05, .05, 32, 1, true), blackM, cam); hood.rotation.x = Math.PI / 2; hood.position.set(.01, -.005, .3);
    // tether to a handrail
    const tp = [V(.42, -.82, .38), V(.5, -.7, .55), V(.75, -.55, .7), V(.86, -.42, .62)];
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tp), 30, .004, 6), cableM);
  }

  /* ---------- lights: two LED lamps in the Node 3 hatch ring ---------- */
  const lamps = [];
  for (const a of [Math.PI / 4, Math.PI * 5 / 4]) {
    const p = V((RB - .12) * Math.cos(a), .12, (RB - .12) * Math.sin(a));
    const housing = add(new THREE.BoxGeometry(.28, .04, .1), lampM, g, { cast: false }); housing.position.copy(p); housing.lookAt(V(0, -1, 0)); housing.layers.enable(LAYER);
    const L = new THREE.PointLight(0xfff0dc, 0, 0, 2); L.position.copy(p).add(V(0, -.05, 0)); L.layers.enable(LAYER); g.add(L); lamps.push(L);
  }

  /* ---------- window glass: transmission loss (multiply) + reflections and smudges (additive) ---------- */
  const cubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const cubeCam = new THREE.CubeCamera(.01, 6, cubeRT);   // its cameras inherit the station scale, so these are metres cubeCam.position.set(0, -.65, 0); g.add(cubeCam);
  for (const c of cubeCam.children) c.layers.set(LAYER);
  const tint = new THREE.MeshBasicMaterial({ color: new THREE.Color(.80, .86, .84), transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true, side: THREE.DoubleSide });
  const refl = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: .04, roughnessMap: ctex(smudgeC, false, 1), metalness: 0, envMap: cubeRT.texture, envMapIntensity: 1.6, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const outerRefl = refl.clone(); outerRefl.envMapIntensity = .6; outerRefl.roughnessMap = null;
  for (const p of glassPanes) {
    for (const [z, mats] of [[.012, [tint, refl]], [-.03, [outerRefl]]]) {
      for (const mat of mats) {
        const geo = new THREE.ShapeGeometry(p.shape, 48); geo.translate(0, 0, z); geo.applyMatrix4(p.f.m);
        const m = new THREE.Mesh(geo, mat); m.renderOrder = 5; g.add(m);   // glass casts no shadow: sunlight comes through
      }
    }
  }

  let cubeAge = 1e9;
  return {
    group: g, lamps, cubeCam,
    // call inside the render (after the floating-origin shift): keep the reflection map fresh every ~30 frames
    updateReflections(renderer, scene) {
      if (++cubeAge < 30) return; cubeAge = 0;
      cubeCam.update(renderer, scene);
    },
    resetReflections() { cubeAge = 1e9; }
  };
}
