/* CMB Immobilien – 3D-Einstieg: Haus mit Herz, komplett aus Code (three.js).
 * Methode: ein festes Canvas hinter der Story, Studiolicht per PMREM, Kamera-Cues pro Abschnitt,
 * Explosionsansicht, eine Uhr für den Puls, Bloom + ACES, adaptive Qualität.
 * Build: npx esbuild src/hero3d.js --bundle --minify --format=iife --outfile=assets/js/hero3d.js
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import HAUS from './haus.json';

const GREEN = 0xa8cd4e;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (t) => t * t * (3 - 2 * t);
const rad = (d) => (d * Math.PI) / 180;
const html = document.documentElement;

/* ---------- Geometrie aus Code ---------- */
function rectPath(shape, w, h, cx = 0, cy = 0) {
  shape.moveTo(cx - w / 2, cy - h / 2);
  shape.lineTo(cx + w / 2, cy - h / 2);
  shape.lineTo(cx + w / 2, cy + h / 2);
  shape.lineTo(cx - w / 2, cy + h / 2);
  shape.closePath();
  return shape;
}

/** Quader mit polierter Fase; Maße sind die Außenmaße. */
function bevBox(w, h, d, r = 0.04) {
  const s = rectPath(new THREE.Shape(), w - 2 * r, h - 2 * r);
  const g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * r, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 1 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  return g;
}

/** Wandtafel mit Öffnungen (Fenster, Tür), extrudiert mit Fase. */
function panel(w, h, d, holes = [], r = 0.04) {
  const s = rectPath(new THREE.Shape(), w - 2 * r, h - 2 * r);
  holes.forEach((o) => s.holes.push(rectPath(new THREE.Path(), o.w + 2 * r, o.h + 2 * r, o.x, o.y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * r, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 1 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  return g;
}

function heartShape(sc, shape = new THREE.Shape(), cy = 0) {
  shape.moveTo(0, cy - 0.95 * sc);
  shape.bezierCurveTo(-1.25 * sc, cy - 0.1 * sc, -0.95 * sc, cy + 0.95 * sc, 0, cy + 0.45 * sc);
  shape.bezierCurveTo(0.95 * sc, cy + 0.95 * sc, 1.25 * sc, cy - 0.1 * sc, 0, cy - 0.95 * sc);
  return shape;
}

/* ---------- Haus: Fotos als Texturen auf sauberer Geometrie ---------- */
const S = 12.5 / 1097;            // Welt-Einheiten pro Bildpixel
const CX = 575.5, YB = HAUS.cuts[6];
const DEPTH = 8.0;

function sidesOnly(geo) {
  const g = geo.groups.find((x) => x.materialIndex === 1);
  const out = new THREE.BufferGeometry();
  ['position', 'normal'].forEach((n) => {
    const a = geo.attributes[n];
    out.setAttribute(n, new THREE.BufferAttribute(a.array.slice(g.start * 3, (g.start + g.count) * 3), 3));
  });
  return out;
}

function noiseTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  const im = x.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const v = 214 + (Math.random() - 0.5) * 34;
    im.data[i * 4] = v; im.data[i * 4 + 1] = v; im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function build() {
  const loader = new THREE.TextureLoader();
  const tex = (u) => { const t = loader.load(u); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const tFront = tex('assets/img/haus/front.jpg');
  const tBack = tex('assets/img/haus/back.jpg');
  const tNoise = noiseTexture();
  const photo = (map, side) => new THREE.MeshStandardMaterial({ map, side, roughness: 0.82, metalness: 0, envMapIntensity: 0.35, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.16 });
  const MF = photo(tFront, THREE.FrontSide);
  const MB = photo(tBack, THREE.BackSide);
  const tSide = tex('assets/img/haus/side.jpg');
  const tRoof = tex('assets/img/haus/roof.jpg'); tRoof.wrapS = tRoof.wrapT = THREE.MirroredRepeatWrapping;
  const tChim = tex('assets/img/haus/chimney.jpg'); tChim.wrapS = tChim.wrapT = THREE.RepeatWrapping;
  const sideMat = (map, extra) => new THREE.MeshStandardMaterial(Object.assign({ map, roughness: 0.85, metalness: 0, envMapIntensity: 0.3, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.14 }, extra));
  const MW = sideMat(tSide), MR = sideMat(tRoof, { color: 0xd6cfc4 }), MC = sideMat(tChim);
  const MS = new THREE.MeshStandardMaterial({ color: 0xb8ad96, map: tNoise, roughness: 0.92, metalness: 0, envMapIntensity: 0.1, emissive: 0x4a463e });
  const M = { heart: new THREE.MeshStandardMaterial({ color: 0x4f9a16, emissive: 0x58c20c, emissiveIntensity: 0.8, roughness: 0.35 }) };

  const root = new THREE.Group();
  const layers = [];
  // Bänder von oben nach unten: 0 Dach … 5 Sockel; layers[] von unten nach oben (Label-Reihenfolge)
  const LIFT = [0, 1.25, 2.5, 3.75, 5.0, 6.35];
  const ORDER = [0.05, 0.1, 0.35, 0.55, 0.78, 1.0];
  let heart;
  for (let li = 0; li < 6; li++) {
    const bi = 5 - li;
    const y0 = HAUS.cuts[bi], y1 = HAUS.cuts[bi + 1];
    const baseY = (YB - y1) * S, hgt = (y1 - y0) * S;
    const g = new THREE.Group();
    g.position.y = baseY;
    root.add(g);
    const pts = HAUS.bands[bi][0];
    const shape = new THREE.Shape(pts.map(([px, py]) => new THREE.Vector2((px - CX) * S, (y1 - py) * S)));
    const EL = (y1 - 292) * S;            // Traufhöhe im Dachband
    const sqz = (q) => {                   // Walmdach: fällt zur Vorder-/Rückseite hin ab, der Mittelgiebel bleibt
      const wgt = smooth(clamp((Math.abs(q.x) - 1.3) / 1.7, 0, 1)), lim = EL + (DEPTH / 2 - Math.abs(q.z)) * 0.6;
      if (q.y > lim) q.y += (lim - q.y) * wgt;
    };
    const densify = (shp) => {
      const v = shp.getPoints(), o = [];
      for (let i = 0; i < v.length; i++) {
        const a0 = v[i], b0 = v[(i + 1) % v.length], n0 = Math.max(1, Math.ceil(a0.distanceTo(b0) / 0.25));
        for (let j = 0; j < n0; j++) o.push(a0.clone().lerp(b0, j / n0));
      }
      return o;
    };
    // Vorder-/Rückseite
    const capV = bi === 0 ? densify(shape).map((v) => { const q = { x: v.x, y: v.y, z: DEPTH / 2 }; sqz(q); return new THREE.Vector2(q.x, q.y); }) : shape.getPoints();
    const cap = new THREE.ShapeGeometry(new THREE.Shape(capV));
    const pos = cap.attributes.position, uvF = [], uvB = [];
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i) / S + CX, py = y1 - pos.getY(i) / S;
      uvF.push(px / 1152, 1 - py / 864);
      uvB.push((2 * CX - px) / 1152, 1 - py / 864);
    }
    const capF = cap, capB = cap.clone();
    capF.setAttribute('uv', new THREE.Float32BufferAttribute(uvF, 2));
    capB.setAttribute('uv', new THREE.Float32BufferAttribute(uvB, 2));
    const f = new THREE.Mesh(capF, MF); f.position.z = DEPTH / 2;
    const b = new THREE.Mesh(capB, MB); b.position.z = -DEPTH / 2;
    // Seitenflächen: Wand (Foto), Dach (Schindeln, Walm), Geschossdecken (Beton)
    let sh2 = shape;
    if (bi === 0) sh2 = new THREE.Shape(densify(shape));
    const raw = new THREE.ExtrudeGeometry(sh2, { depth: DEPTH, steps: bi === 0 ? 20 : 1, bevelEnabled: false });
    const sg = sidesOnly(raw); sg.translate(0, 0, -DEPTH / 2);
    const P = sg.attributes.position;
    const cls = { w: { p: [], u: [] }, r: { p: [], u: [] }, s: { p: [], u: [] } };
    const wallH = bi === 0 ? EL : hgt;
    const cell = { x: (bi % 2) * 0.5, y: Math.floor(bi / 2) / 3 };   // Atlas 2 x 3
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3();
    for (let i = 0; i < P.count; i += 3) {
      A.fromBufferAttribute(P, i); B.fromBufferAttribute(P, i + 1); C.fromBufferAttribute(P, i + 2);
      N.subVectors(C, B).cross(new THREE.Vector3().subVectors(A, B)).normalize();
      const cy = (A.y + B.y + C.y) / 3;
      let k = 'r';
      if (Math.abs(N.y) > 0.95) k = (bi === 0 && N.y > 0 && cy > EL + 0.05) ? 'r' : 's';
      else if (Math.abs(N.y) < 0.2 && !(bi === 0 && cy > EL + 0.05)) k = 'w';
      const V = [A, B, C].map((q) => q.clone());
      if (bi === 0) V.forEach(sqz);
      V.forEach((q, j) => {
        cls[k].p.push(q.x, q.y, q.z);
        if (k === 'w') {
          const u = (DEPTH / 2 - q.z) / DEPTH, t = clamp(q.y / wallH, 0, 1);
          cls[k].u.push(cell.x + 0.004 + u * (0.5 - 0.008), 1 - (cell.y + (1 - t) / 3 * 0.992 + 0.002));
        } else if (k === 'r') cls[k].u.push((q.x + q.z) * 0.3, q.y * 0.9 + (q.z - q.x) * 0.15);
        else cls[k].u.push(q.x * 0.3, q.z * 0.3);
      });
    }
    const mk = (c, mat) => {
      if (!c.p.length) return null;
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.Float32BufferAttribute(c.p, 3));
      gg.setAttribute('uv', new THREE.Float32BufferAttribute(c.u, 2));
      gg.computeVertexNormals();
      return new THREE.Mesh(gg, mat);
    };
    const parts = [f, b, mk(cls.w, MW), mk(cls.r, MR), mk(cls.s, MS)].filter(Boolean);
    if (bi === 0) {      // Schornstein an der rechten Seitenwand
      const ch = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.6, 0.95), MC); ch.position.set(5.85, 1.55, -1.5);
      const cap2 = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 1.1), MS); cap2.position.set(5.85, 2.9, -1.5);
      parts.push(ch, cap2);
    }
    g.add(...parts);
    layers.push({ name: ['sockel', 'verwaltung', 'vermietung', 'verkauf', 'kauf', 'dach'][li], group: g, base: new THREE.Vector3(0, baseY, 0), lift: new THREE.Vector3(0, LIFT[li], 0), order: ORDER[li], center: new THREE.Vector3(0, hgt / 2, 0) });
    if (bi === 0) {
      // Herz exakt an der Bildposition im Mittelgiebel
      const hp = HAUS.heart, hx = hp.reduce((a, q) => a + q[0], 0) / hp.length, hy = (Math.min(...hp.map((q) => q[1])) + Math.max(...hp.map((q) => q[1]))) / 2;
      const hs = new THREE.Shape(hp.map(([px, py]) => new THREE.Vector2((px - 576) * S * 1.04, (292 - py) * S * 1.04)));
      const hg = new THREE.ExtrudeGeometry(hs, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 4, curveSegments: 12 });
      heart = new THREE.Mesh(hg, M.heart);
      heart.position.set(0, (YB - 292) * S - baseY, DEPTH / 2 + 0.01);
      g.add(heart);
    }
  }
  heart.userData.base = heart.position.clone();
  heart.userData.lift = new THREE.Vector3(0, 0.9, 2.4);
  return { root, layers, heart, M };
}

/* ---------- Tageslicht (PMREM): blauer Himmel, warme Sonne, grüne Wiese ---------- */
function skyTexture(stops) {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 256);
  stops.forEach(([p, col]) => g.addColorStop(p, col));
  x.fillStyle = g; x.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const SKY_STOPS = [[0, '#0f55bd'], [0.25, '#1768d0'], [0.4, '#237fe0'], [0.47, '#3a98ec'], [0.5, '#5aaaf0'], [0.512, '#5aaaf0'], [0.52, '#aacd4d'], [1, '#98bb3a']];

function dayEnv(renderer) {
  const env = new THREE.Scene();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.MeshBasicMaterial({ map: skyTexture(SKY_STOPS), side: THREE.BackSide, toneMapped: false }));
  env.add(dome);
  const card = (w, h, color, k, pos) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide, toneMapped: false }));
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  card(20, 14, 0xfff0d8, 5, [-20, 22, 22]); // Sonne, schräg von vorn links
  card(2.4, 30, GREEN, 3, [-30, 6, -14]); // CMB-Grün als Kontur
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(env, 0.03).texture;
  pm.dispose();
  return tex;
}

/* Weiche Kreisfläche (Wolken, Sonnenschein) als Textur */
function softDot(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner); g.addColorStop(0.45, outer); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* Wiese, Garten, Himmel und Sonne. Alles aus Code, keine Fremdbilder. */
function makeWorld(scene) {
  const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  const world = new THREE.Group();
  scene.add(world);

  // Wiese: eine einzige Fläche in CMB-Grün
  const meadow = new THREE.Mesh(new THREE.CircleGeometry(900, 64), new THREE.MeshBasicMaterial({ color: 0xaacd4d }));
  meadow.rotation.x = -Math.PI / 2;
  meadow.position.y = -0.02;
  meadow.visible = false;
  world.add(meadow);

  const mat = (color, rough = 0.9) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, flatShading: true, envMapIntensity: 0.6 });

  const m4 = new THREE.Matrix4();

  // Wiese: einfarbiges Grün, keine Streifen

  // Himmelskuppel, Sonne und Wolken: folgen der Kamera, drehen sich mit ihrem Blickwinkel
  const sky = new THREE.Group();
  scene.add(sky);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 16), new THREE.MeshBasicMaterial({ map: skyTexture(SKY_STOPS), side: THREE.BackSide, fog: false, depthWrite: false }));
  dome.renderOrder = -10;
  dome.visible = false;
  scene.add(dome);
  // Sonnenlicht, kommt immer von schräg vorn links oben (relativ zur Kamera)
  const lights = new THREE.Group();
  scene.add(lights);
  const sunLight = new THREE.DirectionalLight(0xfff1d4, 1.5);
  sunLight.position.set(-16, 22, 26);
  lights.add(sunLight);
  const target = new THREE.Object3D();
  target.position.set(0, 3, 0);
  scene.add(target); sunLight.target = target;
  const fill = new THREE.HemisphereLight(0xbfe0ff, 0xaacd4d, 0.45);
  scene.add(fill);

  return { sky, dome, lights };
}

/* ---------- Start ---------- */
function start() {
  const canvas = document.getElementById('welt');
  const story = document.getElementById('story');
  if (!canvas || !story) return;

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SNAP = /[?&]snap\b/.test(location.search);
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: true, premultipliedAlpha: false });
  } catch (e) {
    html.classList.add('no3d');
    return;
  }
  if (!renderer.getContext()) { html.classList.add('no3d'); return; }

  const isPhone = matchMedia('(pointer: coarse)').matches || innerWidth < 700;
  let dpr = Math.min(devicePixelRatio || 1, isPhone ? 1.75 : 2);
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.88;

  const scene = new THREE.Scene();
  renderer.setClearColor(0x000000, 0); // Küstenfoto liegt als festes CSS-Bild hinter dem Canvas
  scene.environment = dayEnv(renderer);
  scene.environmentIntensity = 0.5;

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 700);
  const { root, layers, heart } = build();
  scene.add(root);

  // Wiese, Garten, Himmel, Sonne
  const world = makeWorld(scene);
  const sc = document.createElement('canvas');
  sc.width = sc.height = 128;
  const sx = sc.getContext('2d');
  const gr = sx.createRadialGradient(64, 64, 6, 64, 64, 64);
  gr.addColorStop(0, 'rgba(0,0,0,.95)'); gr.addColorStop(0.55, 'rgba(0,0,0,.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  sx.fillStyle = gr; sx.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(19, 14), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.01;
  scene.add(shadow);

  // Herzlicht
  const heartLight = new THREE.PointLight(0x7ad21e, 2.5, 10, 2);
  heartLight.position.set(0, 11.5, 5.2);
  scene.add(heartLight);

  // Postprocessing
  const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.4, 0.55, 1.0);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let W = 1, H = 1, inset = 0;
  function resize() {
    W = innerWidth; H = innerHeight;
    // Obere feste Leisten (Kopf + Suchleiste) verdecken Bildfläche: Haus in den sichtbaren Rest einpassen
    const kopf = document.querySelector('.site-header'), such = document.querySelector('.searchbar');
    inset = W >= 900 ? Math.min(((kopf ? kopf.offsetHeight : 0) + (such ? such.offsetHeight : 0)), H * 0.45) : 0;
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    composer.setPixelRatio(dpr);
    composer.setSize(W, H);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    fitHero();
    computeAt();
    if (reduced) frame(0.016, true);
  }

  /* ---------- Kamera-Cues, an Abschnitte gebunden ---------- */
  const CUES = [
    { id: 'beat-hero', frame: 14.3, az: 3, el: 0, t: [0, 4.5, 0], off: 0.2, e: 0, ts: 1 },
    { id: 'beat-close', frame: 3.4, az: 6, el: 4, t: [0, 4.3, 4], off: 0.3, e: 0, ts: 0.22 },
    { id: 'beat-apart', frame: 31, az: -22, el: 7, t: [0, 6.6, 0], off: 0.13, e: 1, ts: 1 },
    { id: 'beat-around', frame: 31, az: 150, el: 12, t: [0, 6.6, 0], off: 0.13, e: 1, ts: 1 },
    { id: 'beat-outro', frame: 14.3, az: 363, el: 0, t: [0, 4.5, 0], off: 0.2, e: 0, ts: 1 },
  ];
  const KEYS = ['frame', 'az', 'el', 'off', 'e', 'ts', 'tx', 'ty', 'tz'];
  CUES.forEach((c) => { [c.tx, c.ty, c.tz] = c.t; });
  // Start-Einstellung: Haus exakt an die Stelle im Küstenfoto setzen (Foto: cover, Position 70 % / 50 %)
  const PH = { w: 1248, h: 831, bx: 908, by: 548, hw: 638, fx: 0.7, fy: 0.5 };
  function fitHero() {
    if (W / H < 1) return;
    const sc = Math.max(W / PH.w, H / PH.h);
    const bx = -(PH.w * sc - W) * PH.fx + PH.bx * sc, by = -(PH.h * sc - H) * PH.fy + PH.by * sc, tw = PH.hw * sc;
    let hF = 12.5 * 1.12 * H / tw, k = 1.12;
    for (let i = 0; i < 3; i++) { k = 1 / (1 - 4 / (1.866 * hF)); hF = 12.5 * k * H / tw; }
    const c = CUES[0];
    c.frame = hF * (H - inset) / H;
    c.off = (bx / W - 0.5) / k;
    c.ty = (by - H / 2) * hF / (H * k) - (inset / 2) * (hF / H);
    c.t[1] = c.ty;
    const o = CUES[CUES.length - 1];   // Ende: Haus wieder original am Gehweg
    o.frame = c.frame; o.off = c.off; o.ty = c.ty; o.t[1] = c.ty;
  }
  let ats = [0, 0.25, 0.5, 0.75, 1];
  function computeAt() {
    const span = Math.max(1, story.offsetHeight - innerHeight);
    ats = CUES.map((c) => {
      const el = document.getElementById(c.id);
      if (!el) return 0;
      return clamp((el.offsetTop + el.offsetHeight / 2 - innerHeight / 2) / span, 0, 1);
    });
    for (let i = 1; i < ats.length; i++) if (ats[i] <= ats[i - 1]) ats[i] = ats[i - 1] + 0.001;
  }
  function goalFor(p) {
    const out = {};
    let i = 0;
    while (i < CUES.length - 2 && p > ats[i + 1]) i++;
    const a = CUES[i], b = CUES[i + 1];
    let u = clamp((p - ats[i]) / (ats[i + 1] - ats[i]), 0, 1);
    u = smooth(clamp((u - 0.12) / 0.76, 0, 1)); // Ruhephase um jeden Cue
    KEYS.forEach((k) => { out[k] = a[k] + (b[k] - a[k]) * u; });
    return out;
  }
  const cur = Object.assign({}, CUES[0]);
  const pos = new THREE.Vector3(), tgt = new THREE.Vector3(), dir = new THREE.Vector3(), right = new THREE.Vector3();
  function placeCamera(s) {
    const asp = W / H;
    let h = s.frame, off = s.off;
    if (asp < 1) { h = s.frame * clamp(0.62 / asp, 1, 2.4); off = 0; }
    else if (s.e > 0.001) {
      // Explosionsansicht: Haus zwischen Textkarte (links) und Beschriftungen (rechts) einpassen.
      // Weicher Übergang (w) statt Sprung: Kamera gleitet vom Normalbild in die Einpassung.
      const card = document.querySelector('#beat-apart .beat-inner');
      const cardR = card ? card.getBoundingClientRect().right : W * 0.4;
      const liW = Math.max.apply(null, labels.map((x) => x.offsetWidth));
      const lx = Math.min(W * 0.77, W - liW - 24) - 14;
      const gap = Math.max(240, lx - cardR - 36);
      const fit = clamp(14.6 * H / gap, 22, 40);
      const k0 = inset > 0 ? H / (H - inset) : 1;
      const h0 = s.frame * k0;
      let h1 = s.frame + (fit - s.frame) * s.e;
      h1 = Math.max(h1, (6.2 + 6.4 * s.e) * 1.45 * k0);
      const w = smooth(clamp(s.e / 0.35, 0, 1));
      h = h0 + (h1 - h0) * w;
      off = s.off + (((cardR + lx) / 2 / W - 0.5) - s.off) * s.e * w;
    }
    else if (inset > 0) h = s.frame * (H / (H - inset));
    const dist = h / 2 / Math.tan(rad(camera.fov / 2));
    const az = rad(s.az), el = rad(s.el);
    dir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    // Beim Herauszoomen die Blickhöhe absenken, damit das ganze Haus samt Sockel im Bild bleibt
    let ty = s.ty;
    if (asp >= 1) { const cap = h * 0.4, w = smooth(clamp((h - 3.4) / 3, 0, 1)); if (cap < ty) ty += (cap - ty) * w; }
    tgt.set(s.tx, ty + (asp < 1 ? h * 0.12 : 0) + (asp >= 1 ? (inset / 2) * (h / H) : 0), s.tz);
    right.set(Math.cos(az), 0, -Math.sin(az)).multiplyScalar(-off * h * asp);
    pos.copy(tgt).addScaledVector(dir, dist).add(right);
    tgt.add(right);
    camera.position.copy(pos);
    camera.lookAt(tgt);
  }

  /* ---------- Beschriftung der Etagen (Projektion auf den Bildschirm) ---------- */
  const labels = [...document.querySelectorAll('#etagen li')];
  const leader = document.getElementById('leader');
  const lines = labels.map(() => {
    const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    leader && leader.appendChild(l);
    return l;
  });
  const v3 = new THREE.Vector3();
  function updateLabels(e) {
    const desktop = W >= 900;
    const vis = desktop ? smooth(clamp((e - 0.8) / 0.2, 0, 1)) * smooth(1 - clamp(Math.abs(cur.az + 22) / 55, 0, 1)) : 0;
    if (!desktop) { labels.forEach((li, i) => { li.style.opacity = ''; li.style.transform = ''; lines[i].style.opacity = 0; }); return; }
    const maxLiW = Math.max.apply(null, labels.map((x) => x.offsetWidth));
    const lx = Math.min(W * 0.77, W - maxLiW - 24);
    const n = labels.length, GAP = 16;
    const px = [], py = [], hh = [];
    for (let i = 0; i < n; i++) {
      const L = layers[i];
      if (!L) { px.push(0); py.push(0); hh.push(0); continue; }
      v3.copy(L.group.position).add(L.center); v3.x = 7.0;
      v3.project(camera);
      px.push((v3.x * 0.5 + 0.5) * W); py.push((-v3.y * 0.5 + 0.5) * H); hh.push(labels[i].offsetHeight);
    }
    // Beschriftungen entzerren: von oben (Index n-1) nach unten mit Mindestabstand, dann um den Schwerpunkt zentrieren
    const ly = py.slice();
    for (let i = n - 2; i >= 0; i--) ly[i] = Math.max(ly[i], ly[i + 1] + (hh[i] + hh[i + 1]) / 2 + GAP);
    const shift = (py.reduce((a, b) => a + b, 0) - ly.reduce((a, b) => a + b, 0)) / n;
    for (let i = 0; i < n; i++) ly[i] += shift;
    labels.forEach((li, i) => {
      if (!layers[i]) return;
      li.style.opacity = vis.toFixed(3);
      li.style.transform = `translate(${lx}px, ${ly[i]}px) translateY(-50%)`;
      lines[i].setAttribute('x1', px[i]); lines[i].setAttribute('y1', py[i]);
      lines[i].setAttribute('x2', lx - 14); lines[i].setAttribute('y2', ly[i]);
      lines[i].style.opacity = (vis * 0.7).toFixed(3);
    });
  }

  /* ---------- Eingabe ---------- */
  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  addEventListener('pointermove', (e) => { ptr.tx = (e.clientX / innerWidth) * 2 - 1; ptr.ty = (e.clientY / innerHeight) * 2 - 1; }, { passive: true });

  /* ---------- Schleife ---------- */
  let time = 0, active = true, fpsAcc = 0, fpsN = 0, tuned = false;
  let last = performance.now();
  const beatOf = (t) => {
    const ph = (t * 0.9) % 1;
    const a = Math.pow(Math.max(0, Math.sin(ph * Math.PI * 2)), 8);
    const b = 0.6 * Math.pow(Math.max(0, Math.sin(ph * Math.PI * 2 - 0.95)), 8);
    return a + b;
  };
  function frame(dtRaw, once) {
    const dt = Math.min(dtRaw, 0.05);
    const span = Math.max(1, story.offsetHeight - innerHeight);
    const p = reduced ? 0 : clamp((scrollY - story.offsetTop) / span, 0, 1);
    const goal = goalFor(p);
    const k = SNAP || once ? 1 : 1 - Math.exp(-dt * 4.5);
    KEYS.forEach((key) => { cur[key] += (goal[key] - cur[key]) * k; });
    time += dt * cur.ts;
    ptr.x += (ptr.tx - ptr.x) * 0.06; ptr.y += (ptr.ty - ptr.y) * 0.06;
    scene.environmentRotation.set(ptr.y * 0.45, -ptr.x * 0.8, 0);

    // Explosion: obere Teile gehen zuerst, kommen zuletzt zurück
    layers.forEach((L) => {
      const delay = (1 - L.order) * 0.42;
      const t = smooth(clamp((cur.e - delay) / 0.58, 0, 1));
      L.group.position.copy(L.base).addScaledVector(L.lift, t);
    });
    const hd = smooth(clamp((cur.e - 0.0) / 0.5, 0, 1));
    heart.position.copy(heart.userData.base).addScaledVector(heart.userData.lift, hd);
    const s = beatOf(time);
    heart.material.emissiveIntensity = 0.7 + 0.9 * s;
    heart.scale.setScalar(1 + 0.07 * s);
    heartLight.intensity = 2.5 + 6 * s;
    heartLight.position.set(0, layers[5].group.position.y + heart.position.y, heart.position.z + 1.8);

    placeCamera(cur);
    world.sky.rotation.y = rad(cur.az); world.lights.rotation.y = rad(cur.az);
    world.sky.position.copy(camera.position); world.dome.position.copy(camera.position);
    updateLabels(cur.e);
    composer.render(dtRaw);
  }

  function tick(now) {
    const dtRaw = (now - last) / 1000;
    last = now;
    if (active) {
      frame(dtRaw, false);
      // adaptive Qualität: erst Auflösung, dann Bloom
      if (!tuned) {
        fpsAcc += dtRaw; fpsN++;
        if (fpsN >= 90) {
          const fps = fpsN / fpsAcc;
          if (fps < 40) {
            if (dpr > 0.8) { dpr = Math.max(0.75, dpr - 0.35); resize(); }
            else { bloom.enabled = false; tuned = true; }
          } else { tuned = true; }
          fpsAcc = 0; fpsN = 0;
        }
      }
    }
    requestAnimationFrame(tick);
  }

  /* ---------- Initialisieren ---------- */
  computeAt();
  resize();
  addEventListener('resize', resize);
  new ResizeObserver(computeAt).observe(story);
  new IntersectionObserver((en) => { active = en[0].isIntersecting; canvas.classList.toggle('aus', !active); }, { threshold: 0 }).observe(story);

  const ready = () => { html.classList.add('bereit'); };
  (renderer.compileAsync ? renderer.compileAsync(scene, camera) : Promise.resolve()).catch(() => {}).then(() => {
    frame(0.016, true);
    ready();
    if (!reduced) requestAnimationFrame(tick);
  });
  window.__cmb3d = { camera, cur, layers, renderer };
}

start();
