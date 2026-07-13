import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { Scorecard } from './scoring.js';
import { GameAudio } from './audio.js';

/* ================= error surface (helps debugging on a phone) ============ */
const fatalEl = document.getElementById('fatal');
window.addEventListener('error', (e) => {
  fatalEl.textContent = 'Something broke:\n' + (e.message || e.error);
  fatalEl.classList.remove('hidden');
});

/* ============================== constants ================================ */
const LANE_W = 1.0668; // regulation lane width (m)
const LANE_HALF = LANE_W / 2;
const GUTTER_W = 0.26;
const PIN_Z = -18.29; // head pin, 60ft from the foul line
const DECK_END = -19.6;
const BALL_R = 0.108;
const PIN_H = 0.381;
const PIN_MASS = 1.55;
const PIN_SPACING = 0.3048;

const State = {
  AIM: 'aim',
  BOWLING: 'bowling',
  SETTLING: 'settling',
  SWEEP: 'sweep',
  DONE: 'done',
};

/*
 * The elemental arsenal. Every ball has a strength and a weakness so the
 * right pick depends on the rack you're facing:
 *  - lava melts whatever it touches but melted pins can't scatter neighbors
 *  - bolt chains to nearby pins (big scatter) but is light and chaotic
 *  - ice is heavy and dead straight but frozen pins stop dead (no pin action)
 *  - laser guarantees ONE pin of your choice; barely disturbs the rest
 */
const ELEMENTS = {
  lava: {
    name: 'LAVA', emoji: '\u{1F30B}', color: 0xff5426, emissive: 0xcc2200,
    css: '#ff6a33', trail: '#ff8a3d', mass: 6.5, speedMult: 1.0, spinMult: 0.9,
    desc: 'Melts every pin it touches. Clean path, but no scatter.',
  },
  bolt: {
    name: 'BOLT', emoji: '⚡', color: 0xffe75c, emissive: 0xa88700,
    css: '#ffe75c', trail: '#fff29a', mass: 5.0, speedMult: 1.25, spinMult: 1.35,
    desc: 'Chain lightning arcs to nearby pins. Huge scatter, wildly chaotic.',
  },
  ice: {
    name: 'ICE', emoji: '❄️', color: 0x9fe8ff, emissive: 0x1f7fa8,
    css: '#9fe8ff', trail: '#c9f2ff', mass: 11.0, speedMult: 0.9, spinMult: 0.2,
    desc: 'Heavy and dead straight. Freezes pins in mid-air — they stop dead.',
  },
  laser: {
    name: 'LASER', emoji: '\u{1F3AF}', color: 0xff3d6e, emissive: 0xb3123f,
    css: '#ff5d8a', trail: '#ff9ab5', mass: 5.5, speedMult: 1.1, spinMult: 0,
    desc: 'Tap a pin to lock on. Homes in and snipes exactly that pin.',
  },
};
let currentElement = 'lava';

/* ============================ three.js setup ============================= */
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05060c);
scene.fog = new THREE.Fog(0x05060c, 14, 34);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 60);
camera.position.set(0, 1.55, 1.9);
let camFovTarget = 68;
const camLook = new THREE.Vector3(0, 0.25, -8);
let shake = 0;

scene.add(new THREE.HemisphereLight(0x8899cc, 0x151021, 0.7));
const key = new THREE.DirectionalLight(0xfff4e0, 2.2);
key.position.set(3, 7, -12);
scene.add(key);

// one small shadow just over the pin deck, where it matters
const deckLight = new THREE.DirectionalLight(0xffffff, 1.4);
deckLight.position.set(1.5, 5, -16.5);
deckLight.target.position.set(0, 0, -18.6);
deckLight.castShadow = true;
deckLight.shadow.mapSize.set(1024, 1024);
deckLight.shadow.camera.left = -1.6;
deckLight.shadow.camera.right = 1.6;
deckLight.shadow.camera.top = 3;
deckLight.shadow.camera.bottom = -3;
deckLight.shadow.camera.near = 1;
deckLight.shadow.camera.far = 12;
scene.add(deckLight, deckLight.target);

const moodA = new THREE.PointLight(0x7d4dff, 14, 12, 1.8);
moodA.position.set(-1.6, 1.6, -6);
scene.add(moodA);
const moodB = new THREE.PointLight(0x2de0ff, 14, 12, 1.8);
moodB.position.set(1.6, 1.6, -12);
scene.add(moodB);

/* ========================= procedural textures =========================== */
function makeWoodTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 1024;
  const g = c.getContext('2d');
  const boards = 13;
  for (let i = 0; i < boards; i++) {
    const shade = 196 + Math.floor(Math.random() * 26);
    g.fillStyle = `rgb(${shade},${Math.floor(shade * 0.74)},${Math.floor(shade * 0.45)})`;
    g.fillRect((i * c.width) / boards, 0, c.width / boards + 1, c.height);
    g.fillStyle = 'rgba(90,50,20,0.25)';
    g.fillRect((i * c.width) / boards, 0, 1.5, c.height);
  }
  for (let i = 0; i < 550; i++) {
    g.fillStyle = `rgba(120,70,30,${Math.random() * 0.08})`;
    g.fillRect(Math.random() * c.width, Math.random() * c.height, 1.5, 8 + Math.random() * 40);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 6);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeGlowSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function makeCrosshair() {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const g = c.getContext('2d');
  g.strokeStyle = '#ff5d8a';
  g.lineWidth = 5;
  g.beginPath();
  g.arc(48, 48, 30, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  for (const [x1, y1, x2, y2] of [[48, 2, 48, 24], [48, 72, 48, 94], [2, 48, 24, 48], [72, 48, 94, 48]]) {
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
  }
  g.stroke();
  return new THREE.CanvasTexture(c);
}

function makeBallTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 16; i++) {
    g.fillStyle = `rgba(0,0,0,${0.12 + Math.random() * 0.18})`;
    g.beginPath();
    g.arc(Math.random() * 128, Math.random() * 128, 4 + Math.random() * 12, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function makeSignTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#07070f';
  g.fillRect(0, 0, 1024, 256);
  g.font = '900 92px -apple-system, Helvetica, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = '#7df9ff';
  g.shadowBlur = 34;
  g.fillStyle = '#d8fbff';
  g.fillText('⚡ ELEMENTAL BOWLING ⚡', 512, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const glowTex = makeGlowSprite();

/* ============================ environment ================================ */
function buildEnvironment() {
  const woodTex = makeWoodTexture();
  const laneMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.28, metalness: 0.1 });
  const lane = new THREE.Mesh(new THREE.BoxGeometry(LANE_W, 0.2, 22.4), laneMat);
  lane.position.set(0, -0.1, -8.5);
  lane.receiveShadow = true;
  scene.add(lane);

  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0d0f1a, roughness: 0.9 });
  for (const side of [-1, 1]) {
    const gutter = new THREE.Mesh(new THREE.BoxGeometry(GUTTER_W, 0.2, 19.7), darkMat);
    gutter.position.set(side * (LANE_HALF + GUTTER_W / 2), -0.16, -9.8);
    scene.add(gutter);

    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 19.7), darkMat);
    rail.position.set(side * (LANE_HALF + GUTTER_W + 0.06), 0.03, -9.8);
    scene.add(rail);

    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.015, 19.7),
      new THREE.MeshBasicMaterial({ color: side < 0 ? 0x8a2dff : 0x2de0ff, toneMapped: false })
    );
    strip.position.set(side * (LANE_HALF + GUTTER_W + 0.06), 0.29, -9.8);
    scene.add(strip);
  }

  // foul line
  const foul = new THREE.Mesh(
    new THREE.BoxGeometry(LANE_W, 0.002, 0.03),
    new THREE.MeshBasicMaterial({ color: 0x222233 })
  );
  foul.position.set(0, 0.001, 0);
  scene.add(foul);

  // lane arrows
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(0, 0.1);
  arrowShape.lineTo(-0.035, -0.06);
  arrowShape.lineTo(0.035, -0.06);
  arrowShape.closePath();
  const arrowGeo = new THREE.ShapeGeometry(arrowShape);
  const arrowMat = new THREE.MeshBasicMaterial({ color: 0x5a2f18 });
  for (let i = -3; i <= 3; i++) {
    const a = new THREE.Mesh(arrowGeo, arrowMat);
    a.rotation.x = -Math.PI / 2;
    a.position.set(i * 0.1524, 0.002, -(4.9 - Math.abs(i) * 0.3));
    scene.add(a);
  }

  // pin spot markers
  const spotGeo = new THREE.CircleGeometry(0.03, 12);
  const spotMat = new THREE.MeshBasicMaterial({ color: 0x8a5a30 });
  for (const [x, z] of pinSpots()) {
    const s = new THREE.Mesh(spotGeo, spotMat);
    s.rotation.x = -Math.PI / 2;
    s.position.set(x, 0.0015, z);
    scene.add(s);
  }

  // pit + back wall + neon sign
  const pitFloor = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 2.4), darkMat);
  pitFloor.position.set(0, -0.85, -20.4);
  scene.add(pitFloor);
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(6, 3.4, 0.2), darkMat);
  backWall.position.set(0, 0.9, -21.4);
  scene.add(backWall);
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(3.6, 0.9),
    new THREE.MeshBasicMaterial({ map: makeSignTexture(), toneMapped: false })
  );
  sign.position.set(0, 1.55, -21.28);
  scene.add(sign);

  // surrounding floor
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 50),
    new THREE.MeshStandardMaterial({ color: 0x090a12, roughness: 1 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.62, -10);
  scene.add(floor);
}

function pinSpots() {
  const spots = [];
  const rowZ = PIN_SPACING * Math.sqrt(3) / 2;
  for (let r = 0; r < 4; r++) {
    for (let i = 0; i <= r; i++) {
      spots.push([(i - r / 2) * PIN_SPACING, PIN_Z - r * rowZ]);
    }
  }
  return spots;
}

/* ============================ physics world ============================== */
const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
world.broadphase = new CANNON.SAPBroadphase(world);
world.allowSleep = true;
world.solver.iterations = 12;

const matBall = new CANNON.Material('ball');
const matLane = new CANNON.Material('lane');
const matPin = new CANNON.Material('pin');
world.addContactMaterial(new CANNON.ContactMaterial(matBall, matLane, { friction: 0.05, restitution: 0.08 }));
world.addContactMaterial(new CANNON.ContactMaterial(matBall, matPin, { friction: 0.12, restitution: 0.4 }));
world.addContactMaterial(new CANNON.ContactMaterial(matPin, matLane, { friction: 0.45, restitution: 0.05 }));
world.addContactMaterial(new CANNON.ContactMaterial(matPin, matPin, { friction: 0.2, restitution: 0.4 }));

function staticBox(hx, hy, hz, x, y, z, material = matLane) {
  const b = new CANNON.Body({ mass: 0, material, shape: new CANNON.Box(new CANNON.Vec3(hx, hy, hz)) });
  b.position.set(x, y, z);
  world.addBody(b);
  return b;
}

function buildPhysicsStatics() {
  // lane surface (top at y=0), from behind the ball to the end of the deck
  staticBox(LANE_HALF, 0.1, 11.2, 0, -0.1, -8.5);
  // gutters, sunken 6cm
  for (const side of [-1, 1]) {
    staticBox(GUTTER_W / 2, 0.1, 9.85, side * (LANE_HALF + GUTTER_W / 2), -0.16, -9.8);
    staticBox(0.06, 0.25, 9.85, side * (LANE_HALF + GUTTER_W + 0.06), 0.03, -9.8);
  }
  // pit floor and pit back wall so everything comes to rest
  staticBox(2, 0.1, 1.2, 0, -0.85, -20.4);
  staticBox(3, 1.5, 0.1, 0, 0.6, -21.3);
}

/* ================================= pins ================================== */
function pinLatheGeometry() {
  const profile = [
    [0, 0], [0.045, 0.003], [0.058, 0.05], [0.055, 0.115], [0.037, 0.19],
    [0.03, 0.24], [0.033, 0.285], [0.031, 0.32], [0.019, 0.365], [0.012, 0.378], [0, PIN_H],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const geo = new THREE.LatheGeometry(profile, 20);
  geo.translate(0, -PIN_H / 2, 0);
  return geo;
}

const pinGeo = pinLatheGeometry();
const pinStripeGeo = new THREE.TorusGeometry(0.0335, 0.007, 8, 20);
const pinShape = new CANNON.Cylinder(0.032, 0.055, PIN_H, 10);

let pins = [];

function spawnPins() {
  clearPins();
  for (const [x, z] of pinSpots()) {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf5f2ec, roughness: 0.32 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xd42a3c, roughness: 0.4 });
    const group = new THREE.Group();
    const m = new THREE.Mesh(pinGeo, bodyMat);
    m.castShadow = true;
    group.add(m);
    for (const sy of [0.285, 0.315]) {
      const stripe = new THREE.Mesh(pinStripeGeo, stripeMat);
      stripe.rotation.x = Math.PI / 2;
      stripe.position.y = sy - PIN_H / 2;
      group.add(stripe);
    }
    group.position.set(x, PIN_H / 2, z);
    scene.add(group);

    const body = new CANNON.Body({ mass: PIN_MASS, material: matPin, shape: pinShape });
    body.position.set(x, PIN_H / 2, z);
    body.linearDamping = 0.01;
    body.angularDamping = 0.01;
    body.allowSleep = true;
    body.sleepSpeedLimit = 0.4;
    body.sleepTimeLimit = 0.6;
    body.isPin = true;
    world.addBody(body);

    const pin = { body, group, mats: [bodyMat, stripeMat], state: 'up' };
    body.pinRef = pin;
    body.addEventListener('collide', (e) => {
      const v = e.contact.getImpactVelocityAlongNormal();
      if (Math.abs(v) > 0.9) audio.pinHit(Math.min(Math.abs(v) / 7, 1));
    });
    pins.push(pin);
  }
}

function clearPins() {
  for (const p of pins) {
    if (p.body.world) world.removeBody(p.body);
    scene.remove(p.group);
  }
  pins = [];
}

const _tmpUp = new CANNON.Vec3();
function isStanding(pin) {
  if (pin.state !== 'up') return false;
  pin.body.quaternion.vmult(CANNON.Vec3.UNIT_Y, _tmpUp);
  const b = pin.body.position;
  return (
    _tmpUp.y > 0.75 &&
    b.y > 0.05 && b.y < 0.35 &&
    Math.abs(b.x) < LANE_HALF + 0.15 &&
    b.z < -16.5 && b.z > DECK_END - 0.05
  );
}

const countStanding = () => pins.filter(isStanding).length;

function pinsCalm() {
  return pins.every((p) => {
    if (p.state !== 'up' && p.state !== 'down') return true;
    if (!p.body.world) return true;
    if (p.body.sleepState === CANNON.Body.SLEEPING) return true;
    return p.body.velocity.lengthSquared() < 0.05 && p.body.angularVelocity.lengthSquared() < 0.4;
  });
}

/* ================================= ball ================================== */
const ballTex = makeBallTexture();
const ballMat = new THREE.MeshStandardMaterial({
  map: ballTex, color: 0xff5426, emissive: 0xcc2200,
  emissiveIntensity: 0.45, roughness: 0.25, metalness: 0.3,
});
const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 28, 20), ballMat);
ballMesh.castShadow = true;
scene.add(ballMesh);

const ballBody = new CANNON.Body({
  mass: 6.5, material: matBall, shape: new CANNON.Sphere(BALL_R),
});
ballBody.position.set(0, BALL_R, 0);
ballBody.linearDamping = 0.005;
ballBody.allowSleep = true;
ballBody.sleepSpeedLimit = 0.15;
world.addBody(ballBody);

// soft blob shadow that follows the ball down the lane
const blob = new THREE.Mesh(
  new THREE.CircleGeometry(BALL_R * 1.15, 20),
  new THREE.MeshBasicMaterial({ map: glowTex, color: 0x000000, transparent: true, opacity: 0.4 })
);
blob.rotation.x = -Math.PI / 2;
scene.add(blob);

// aim chevrons
const aimGroup = new THREE.Group();
const chevMat = new THREE.MeshBasicMaterial({ color: 0xff5426, transparent: true, opacity: 0.5, toneMapped: false });
{
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.09);
  shape.lineTo(-0.05, -0.03);
  shape.lineTo(0, 0.02);
  shape.lineTo(0.05, -0.03);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  for (let i = 0; i < 3; i++) {
    const c = new THREE.Mesh(geo, chevMat);
    c.rotation.x = -Math.PI / 2;
    c.position.set(0, 0.004, -1.3 - i * 0.5);
    aimGroup.add(c);
  }
}
scene.add(aimGroup);

// laser lock-on marker
const lockMarker = new THREE.Sprite(
  new THREE.SpriteMaterial({ map: makeCrosshair(), transparent: true, depthTest: false })
);
lockMarker.scale.set(0.22, 0.22, 1);
lockMarker.visible = false;
scene.add(lockMarker);

/* ============================== particles ================================ */
const particles = [];
const particlePool = [];

function spawnParticle(pos, vel, color, life, scale, gravity = 0) {
  let sp = particlePool.pop();
  if (!sp) {
    sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    scene.add(sp);
  }
  sp.visible = true;
  sp.material.color.set(color);
  sp.material.opacity = 1;
  sp.position.copy(pos);
  sp.scale.set(scale, scale, 1);
  particles.push({ sp, vel: vel.clone(), life, maxLife: life, gravity, baseScale: scale });
  if (particles.length > 130) killParticle(particles.shift());
}

function killParticle(p) {
  p.sp.visible = false;
  particlePool.push(p.sp);
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) {
      killParticle(p);
      particles.splice(i, 1);
      continue;
    }
    p.vel.y -= p.gravity * dt;
    p.sp.position.addScaledVector(p.vel, dt);
    const k = p.life / p.maxLife;
    p.sp.material.opacity = k;
    const s = p.baseScale * (0.5 + 0.5 * k);
    p.sp.scale.set(s, s, 1);
  }
}

function burst(pos, color, n, speed, life = 0.5) {
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3(
      (Math.random() - 0.5) * 2, Math.random() * 1.2, (Math.random() - 0.5) * 2
    ).normalize().multiplyScalar(speed * (0.4 + Math.random() * 0.6));
    spawnParticle(pos, v, color, life * (0.6 + Math.random() * 0.6), 0.1 + Math.random() * 0.12, 2.5);
  }
}

/* ------- lightning bolts (jagged additive lines, very short-lived) ------- */
const bolts = [];
function spawnBolt(from, to, color = 0xfff8b0) {
  const pts = [];
  const segs = 7;
  for (let i = 0; i <= segs; i++) {
    const p = from.clone().lerp(to, i / segs);
    if (i > 0 && i < segs) {
      p.x += (Math.random() - 0.5) * 0.14;
      p.y += (Math.random() - 0.5) * 0.14 + 0.06;
      p.z += (Math.random() - 0.5) * 0.14;
    }
    pts.push(p);
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({
    color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const line = new THREE.Line(geo, mat);
  scene.add(line);
  bolts.push({ line, life: 0.18 });
}

function updateBolts(dt) {
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i];
    b.life -= dt;
    if (b.life <= 0) {
      scene.remove(b.line);
      b.line.geometry.dispose();
      b.line.material.dispose();
      bolts.splice(i, 1);
    } else {
      b.line.material.opacity = b.life / 0.18;
    }
  }
}

// short-lived point light flashes (lightning, laser, lava)
const flashes = [];
function flash(pos, color, intensity = 40, life = 0.25) {
  const l = new THREE.PointLight(color, intensity, 6, 2);
  l.position.copy(pos);
  scene.add(l);
  flashes.push({ l, life, maxLife: life, intensity });
}
function updateFlashes(dt) {
  for (let i = flashes.length - 1; i >= 0; i--) {
    const f = flashes[i];
    f.life -= dt;
    if (f.life <= 0) {
      scene.remove(f.l);
      flashes.splice(i, 1);
    } else {
      f.l.intensity = f.intensity * (f.life / f.maxLife);
    }
  }
}

/* ========================== game state + HUD ============================= */
const audio = new GameAudio();
let scorecard = new Scorecard();
let state = State.AIM;
let aimX = 0;
let standingBefore = 10;
let strikeStreak = 0;
let spinAmount = 0;
let stallTimer = 0;
let bowlTimer = 0;
let settleTimer = 0;
let sweepTimer = 0;
let sweepResetAll = false;
let powerUsed = false; // one elemental trigger per throw (bolt chain)
let targetPin = null; // laser lock
let laserZapped = false;

const melts = []; // {pin, t}
const meltQueue = []; // pins to melt, deferred so we never remove bodies mid-step
const freezePending = []; // {pin, at}
const chainQueue = []; // {pin, at, from}

const el = (id) => document.getElementById(id);
const framePill = el('frame-pill');
const scorePill = el('score-pill');
const messageEl = el('message');
const toastEl = el('toast');
const hintEl = el('hint');
const scoreboardEl = el('scoreboard');
const elementsEl = el('elements');

let msgTimer = null;
function showMessage(text, ms = 1400) {
  messageEl.textContent = text;
  messageEl.classList.add('show');
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => messageEl.classList.remove('show'), ms);
}

let toastTimer = null;
function showToast(text, ms = 1800) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function updateHUD() {
  if (scorecard.over) {
    framePill.textContent = 'GAME OVER';
  } else {
    const rollNum = scorecard.currentRolls.length + 1;
    framePill.textContent = `FRAME ${scorecard.frame + 1} · ROLL ${rollNum}`;
  }
  scorePill.textContent = `SCORE ${scorecard.total()}`;
}

function updateHint() {
  if (state !== State.AIM) {
    hintEl.style.opacity = '0';
    return;
  }
  hintEl.style.opacity = '1';
  hintEl.innerHTML =
    currentElement === 'laser'
      ? 'tap a pin to lock on · swipe up to fire'
      : '◀ drag to aim ▶ · swipe up to bowl · curve your swipe to hook';
}

/* ------------------------------ element bar ------------------------------ */
function buildElementBar() {
  for (const [k, e] of Object.entries(ELEMENTS)) {
    const btn = document.createElement('button');
    btn.className = 'el-btn' + (k === currentElement ? ' sel' : '');
    btn.style.setProperty('--el', e.css);
    btn.innerHTML = `${e.emoji}<span class="el-name">${e.name}</span>`;
    btn.addEventListener('click', () => {
      if (state !== State.AIM) return;
      audio.unlock();
      currentElement = k;
      document.querySelectorAll('.el-btn').forEach((b) => b.classList.remove('sel'));
      btn.classList.add('sel');
      applyElement();
      showToast(`${e.emoji} ${e.desc}`);
    });
    elementsEl.appendChild(btn);
  }
}

function applyElement() {
  const e = ELEMENTS[currentElement];
  ballMat.color.set(e.color);
  ballMat.emissive.set(e.emissive);
  chevMat.color.set(e.color);
  if (currentElement !== 'laser') setTarget(null);
  updateHint();
}

function setTarget(pin) {
  targetPin = pin;
  lockMarker.visible = !!pin;
  if (pin) {
    audio.lock();
    showToast('\u{1F3AF} locked on — swipe to fire');
  }
}

/* =========================== elemental powers ============================ */
function meltPin(pin) {
  if (pin.state !== 'up') return;
  pin.state = 'melted';
  world.removeBody(pin.body);
  melts.push({ pin, t: 0 });
  const pos = pin.group.position.clone();
  pos.y = 0.15;
  burst(pos, '#ff8a3d', 10, 1.6, 0.5);
  flash(pos, 0xff5426, 26, 0.3);
  audio.sizzle();
}

function chainLightning(impactPos) {
  const targets = pins
    .filter((p) => isStanding(p))
    .map((p) => ({ p, d: p.group.position.distanceTo(impactPos) }))
    .filter((t) => t.d > 0.02 && t.d < 1.2)
    .sort((a, b) => a.d - b.d)
    .slice(0, 4);
  let from = impactPos.clone();
  from.y = 0.3;
  targets.forEach((t, i) => {
    chainQueue.push({ pin: t.p, at: bowlTimer + 0.08 + i * 0.1, from: from.clone() });
    from = t.p.group.position.clone();
    from.y = 0.3;
  });
  if (targets.length) audio.thunder();
}

function fireChainStrike(entry) {
  const pin = entry.pin;
  if (pin.state !== 'up' || !pin.body.world) return;
  const to = pin.group.position.clone();
  to.y = 0.32;
  spawnBolt(entry.from, to);
  flash(to, 0xffe75c, 45, 0.2);
  burst(to, '#fff29a', 8, 1.8, 0.35);
  pin.body.wakeUp();
  const imp = new CANNON.Vec3(
    (Math.random() - 0.5) * 3, 1.2 + Math.random() * 1.5, -(2.2 + Math.random() * 3.2)
  );
  pin.body.applyImpulse(imp, new CANNON.Vec3(0, 0.12, 0));
  audio.crackle();
  shake = Math.max(shake, 0.05);
}

function freezePin(pin) {
  if (pin.state !== 'up' || !pin.body.world) return;
  // only freeze pins that are actually flying — a grazed standing pin stays up
  if (pin.body.velocity.length() < 1.4) return;
  pin.state = 'frozen';
  pin.body.velocity.setZero();
  pin.body.angularVelocity.setZero();
  pin.body.type = CANNON.Body.STATIC;
  pin.body.mass = 0;
  pin.body.updateMassProperties();
  for (const m of pin.mats) {
    m.color.lerp(new THREE.Color(0x9fe8ff), 0.65);
    m.transparent = true;
    m.opacity = 0.88;
    m.roughness = 0.1;
  }
  burst(pin.group.position, '#c9f2ff', 10, 1.0, 0.6);
  audio.freeze();
}

function laserZap() {
  if (!targetPin || laserZapped) return;
  laserZapped = true;
  const from = new THREE.Vector3().copy(ballBody.position);
  const to = targetPin.group.position.clone();
  to.y = 0.22;
  spawnBolt(from, to, 0xff5d8a);
  spawnBolt(from, to, 0xffffff);
  flash(to, 0xff3d6e, 55, 0.3);
  burst(to, '#ff9ab5', 14, 2.2, 0.45);
  if (targetPin.body.world) {
    targetPin.body.wakeUp();
    const dir = new CANNON.Vec3(to.x - from.x, 0.35, to.z - from.z);
    dir.normalize();
    dir.scale(10, dir);
    targetPin.body.applyImpulse(dir, new CANNON.Vec3(0, 0.1, 0));
  }
  audio.zap();
  shake = Math.max(shake, 0.1);
}

// ball contact drives lava melt, bolt chain, and ice freeze
ballBody.addEventListener('collide', (e) => {
  if (state !== State.BOWLING || !e.body.isPin) return;
  const pin = e.body.pinRef;
  if (currentElement === 'lava') {
    if (!meltQueue.includes(pin)) meltQueue.push(pin);
    ballBody.velocity.scale(0.96, ballBody.velocity); // pins barely slow it
  } else if (currentElement === 'bolt' && !powerUsed) {
    powerUsed = true;
    chainLightning(new THREE.Vector3().copy(ballBody.position));
  } else if (currentElement === 'ice') {
    freezePending.push({ pin, at: bowlTimer + 0.22 });
    shake = Math.max(shake, 0.06);
  }
});

function updateMelts(dt) {
  for (let i = melts.length - 1; i >= 0; i--) {
    const m = melts[i];
    m.t += dt;
    const k = Math.max(1 - m.t / 0.7, 0.02);
    m.pin.group.scale.set(1 + (1 - k) * 0.7, k, 1 + (1 - k) * 0.7);
    m.pin.group.position.y = (PIN_H / 2) * k;
    for (const mat of m.pin.mats) {
      mat.emissive = new THREE.Color(0xff3300);
      mat.emissiveIntensity = (1 - k) * 1.4;
      mat.transparent = true;
      mat.opacity = Math.min(1, k * 2.5);
    }
    if (m.t >= 0.7) {
      scene.remove(m.pin.group);
      melts.splice(i, 1);
    }
  }
}

/* ============================== input ==================================== */
let pointerId = null;
let swipePts = [];
let totalUp = 0;
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

canvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (pointerId !== null) return;
  pointerId = e.pointerId;
  swipePts = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
  totalUp = 0;
});

canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== pointerId || !swipePts.length) return;
  const last = swipePts[swipePts.length - 1];
  const dx = e.clientX - last.x;
  swipePts.push({ x: e.clientX, y: e.clientY, t: performance.now() });
  if (swipePts.length > 80) swipePts.shift();
  totalUp = swipePts[0].y - e.clientY;
  // horizontal drag aims — until an upward swipe is clearly underway
  if (state === State.AIM && totalUp < 40 && currentElement !== 'laser') {
    aimX = clamp(aimX + dx * 0.0035, -(LANE_HALF - BALL_R - 0.01), LANE_HALF - BALL_R - 0.01);
    ballBody.position.x = aimX;
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (e.pointerId !== pointerId) return;
  pointerId = null;
  if (window.__DEBUG) console.log('[up]', state, 'pts:', swipePts.length);
  if (state !== State.AIM || !swipePts.length) return;

  const first = swipePts[0];
  const last = swipePts[swipePts.length - 1];
  const moved = Math.hypot(last.x - first.x, last.y - first.y);
  const dur = last.t - first.t;

  // a quick tap in laser mode = lock onto a pin
  if (currentElement === 'laser' && moved < 14 && dur < 350) {
    pickPinAt(e.clientX, e.clientY);
    return;
  }

  const throwData = analyzeSwipe(swipePts);
  if (window.__DEBUG) console.log('[swipe]', JSON.stringify(throwData), JSON.stringify(swipePts.map((p) => [p.x, p.y, Math.round(p.t)])));
  if (throwData) launchBall(throwData);
  swipePts = [];
});

canvas.addEventListener('pointercancel', () => {
  pointerId = null;
  swipePts = [];
});

function analyzeSwipe(pts) {
  if (pts.length < 3) return null;
  const last = pts[pts.length - 1];
  let i0 = pts.length - 2;
  while (i0 > 0 && last.t - pts[i0].t < 120) i0--;
  const p0 = pts[i0];
  const dt = Math.max(last.t - p0.t, 1);
  const upSpeed = (p0.y - last.y) / dt; // px per ms, positive = up
  if (upSpeed < 0.45) return null;
  if (pts[0].y - last.y < 60) return null;

  const angle = clamp(Math.atan2(last.x - p0.x, p0.y - last.y), -0.35, 0.35) * 0.12;

  // curvature of the swipe = hook spin
  const mid = pts[Math.floor(pts.length / 2)];
  const a1 = Math.atan2(mid.x - pts[0].x, pts[0].y - mid.y);
  const a2 = Math.atan2(last.x - mid.x, mid.y - last.y);
  const spin = clamp((a2 - a1) * 1.8, -1, 1);

  const speed = clamp(5.5 + upSpeed * 4.2, 6, 13);
  return { speed, angle, spin };
}

function pickPinAt(clientX, clientY) {
  const ndc = new THREE.Vector2(
    (clientX / window.innerWidth) * 2 - 1,
    -(clientY / window.innerHeight) * 2 + 1
  );
  // pick the standing pin whose screen position is nearest the tap
  let best = null;
  let bestDist = 0.09; // NDC tolerance — forgiving for thumbs
  const v = new THREE.Vector3();
  for (const p of pins) {
    if (!isStanding(p)) continue;
    v.copy(p.group.position);
    v.y = 0.25;
    v.project(camera);
    const d = Math.hypot((v.x - ndc.x) * 0.5, (v.y - ndc.y) * 0.5 / camera.aspect);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  if (best) setTarget(best);
}

/* ============================ throw / resolve ============================ */
function launchBall({ speed, angle, spin }) {
  const e = ELEMENTS[currentElement];
  ballBody.mass = e.mass;
  ballBody.updateMassProperties();
  ballBody.wakeUp();

  const v = speed * e.speedMult;
  const vel = new CANNON.Vec3(Math.sin(angle) * v, 0, -Math.cos(angle) * v);
  ballBody.velocity.copy(vel);
  // rolling angular velocity + visible side spin
  const w = new CANNON.Vec3(0, 1, 0).cross(vel);
  w.scale(1 / BALL_R, w);
  w.y = spin * 10;
  ballBody.angularVelocity.copy(w);

  spinAmount = spin * e.spinMult;
  powerUsed = false;
  laserZapped = false;
  stallTimer = 0;
  bowlTimer = 0;
  state = State.BOWLING;
  aimGroup.visible = false;
  audio.whoosh();
  showToast(`${(v * 2.237).toFixed(1)} mph`, 900);
  updateHint();
}

function ballFinished() {
  if (state !== State.BOWLING) return;
  state = State.SETTLING;
  settleTimer = 0;
  audio.setRoll(0);
}

function tally() {
  const standingNow = countStanding();
  const knocked = Math.max(standingBefore - standingNow, 0);
  const res = scorecard.recordRoll(knocked);
  pins.forEach((p) => {
    if (p.state === 'up' && !isStanding(p)) p.state = 'down';
  });

  if (res.event === 'strike') {
    strikeStreak++;
    showMessage(strikeStreak >= 3 ? 'TURKEY! \u{1F983}' : strikeStreak === 2 ? 'DOUBLE!' : 'STRIKE!', 1700);
    audio.fanfare('strike');
  } else if (res.event === 'spare') {
    strikeStreak = 0;
    showMessage('SPARE!', 1500);
    audio.fanfare('spare');
  } else {
    strikeStreak = 0;
    showMessage(knocked === 0 ? 'GUTTER…' : `${knocked} DOWN`, 1100);
  }

  updateHUD();
  if (res.gameOver) {
    state = State.DONE;
    setTimeout(() => renderScoreboard(true), 1600);
  } else {
    beginSweep(res.resetPins);
  }
}

function beginSweep(resetAll) {
  state = State.SWEEP;
  sweepResetAll = resetAll;
  ballMesh.visible = false;
  blob.visible = false;
  setTarget(null);
  let removed = 0;
  for (const p of pins) {
    if (p.state === 'frozen') {
      burst(p.group.position, '#c9f2ff', 12, 1.6, 0.5);
      audio.shatter();
      if (p.body.world) world.removeBody(p.body);
      scene.remove(p.group);
      p.state = 'swept';
      removed++;
    } else if (p.state === 'down') {
      if (p.body.world) world.removeBody(p.body);
      p.state = 'sweeping';
      p.sweepT = 0;
      removed++;
    }
  }
  sweepTimer = removed || melts.length ? 0.7 : 0.3;
}

function finishSweep() {
  for (const p of pins) {
    if (p.state === 'sweeping') {
      scene.remove(p.group);
      p.state = 'swept';
    }
  }
  if (sweepResetAll) {
    spawnPins();
  } else {
    pins = pins.filter((p) => p.state === 'up');
  }
  standingBefore = countStanding();
  resetBall();
  state = State.AIM;
  updateHUD();
  updateHint();
  applyElement(); // restore laser scope if still selected
}

function resetBall() {
  ballBody.velocity.setZero();
  ballBody.angularVelocity.setZero();
  ballBody.position.set(aimX, BALL_R, 0);
  ballBody.sleep();
  ballMesh.visible = true;
  blob.visible = true;
  aimGroup.visible = true;
}

function newGame() {
  scorecard = new Scorecard();
  strikeStreak = 0;
  melts.length = 0;
  meltQueue.length = 0;
  freezePending.length = 0;
  chainQueue.length = 0;
  spawnPins();
  standingBefore = 10;
  resetBall();
  state = State.AIM;
  scoreboardEl.classList.add('hidden');
  updateHUD();
  updateHint();
  applyElement();
}

/* ============================ scoreboard ================================= */
function renderScoreboard(final) {
  const scores = scorecard.frameScores();
  let html = `<div class="sb-title">${final ? 'FINAL' : 'SCORECARD'}</div>`;
  if (final) {
    html += `<div class="sb-final">${scorecard.total()}</div><div class="sb-sub">nice bowling.</div>`;
  }
  html += '<div class="sb-grid">';
  for (let f = 0; f < 10; f++) {
    const cur = !scorecard.over && f === scorecard.frame ? ' cur' : '';
    const syms = scorecard.frameSymbols(f).join(' ');
    const total = scores[f] === null ? '' : scores[f];
    html += `<div class="sb-frame${cur}"><div class="sb-fnum">${f + 1}</div><div class="sb-rolls">${syms || '&nbsp;'}</div><div class="sb-total">${total}</div></div>`;
  }
  html += '</div>';
  html += `<button class="neon" id="sb-btn">${final ? 'BOWL AGAIN' : 'CLOSE'}</button>`;
  scoreboardEl.innerHTML = html;
  scoreboardEl.classList.remove('hidden');
  document.getElementById('sb-btn').addEventListener('click', () => {
    if (final) newGame();
    else scoreboardEl.classList.add('hidden');
  });
}

scorePill.addEventListener('click', () => {
  if (state === State.AIM) renderScoreboard(false);
});

/* ============================== camera =================================== */
const camPosTarget = new THREE.Vector3();
const camLookTarget = new THREE.Vector3();

function updateCamera(dt) {
  if (state === State.BOWLING || state === State.SETTLING) {
    // chase the ball down the lane and punch the zoom in as it nears the deck
    const t = clamp(ballBody.position.z / PIN_Z, 0, 1); // 0 = foul line, 1 = at the pins
    const bz = Math.max(ballBody.position.z, -15.9);
    camPosTarget.set(ballBody.position.x * 0.55, 1.05 - 0.3 * t, bz + 2.5);
    const lookZ = Math.max(Math.min(ballBody.position.z - 2, -4), PIN_Z - 0.5);
    camLookTarget.set(ballBody.position.x * 0.8, 0.22, lookZ);
    camFovTarget = 68 - 30 * t;
  } else if (currentElement === 'laser' && state === State.AIM) {
    camPosTarget.set(0, 1.35, 1.9);
    camLookTarget.set(0, 0.22, PIN_Z);
    camFovTarget = 22;
  } else {
    camPosTarget.set(aimX * 0.4, 1.55, 1.9);
    camLookTarget.set(aimX * 0.7, 0.25, -6);
    camFovTarget = 68;
  }
  const k = 1 - Math.exp(-6 * dt);
  camera.position.lerp(camPosTarget, k);
  camLook.lerp(camLookTarget, k);
  if (shake > 0.001) {
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
    shake *= Math.exp(-7 * dt);
  }
  camera.lookAt(camLook);
  if (Math.abs(camera.fov - camFovTarget) > 0.1) {
    camera.fov += (camFovTarget - camera.fov) * Math.min(dt * 5, 1);
    camera.updateProjectionMatrix();
  }
}

/* ============================== main loop ================================ */
const HOOK_FRONT = 0.25;
const HOOK_BACK = 0.55;
let trailTick = 0;

const clock = new THREE.Clock();

function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.05);
  world.step(1 / 120, dt, 5);

  if (state === State.BOWLING) {
    bowlTimer += dt;
    const speed = ballBody.velocity.length();
    const onLane = ballBody.position.y < BALL_R + 0.03 && ballBody.position.z > DECK_END;

    // hook: swipe curve bends the ball, hardest on the dry backend
    if (onLane && Math.abs(spinAmount) > 0.01 && Math.abs(ballBody.position.x) < LANE_HALF) {
      const a = spinAmount * (ballBody.position.z < -12 ? HOOK_BACK : HOOK_FRONT);
      ballBody.applyForce(new CANNON.Vec3(a * ballBody.mass, 0, 0));
    }

    // laser homing toward the locked pin
    if (currentElement === 'laser' && targetPin && !laserZapped) {
      const dz = ballBody.position.z - targetPin.group.position.z;
      const vz = -ballBody.velocity.z;
      if (dz > 0.05 && vz > 0.5) {
        const t = dz / vz;
        const desiredVx = (targetPin.group.position.x - ballBody.position.x) / Math.max(t, 0.15);
        ballBody.velocity.x += (clamp(desiredVx, -3, 3) - ballBody.velocity.x) * Math.min(dt * 6, 1);
      }
      if (dz < 1.0) laserZap();
    }

    // elemental trail
    trailTick += dt;
    if (trailTick > 0.03 && speed > 2) {
      trailTick = 0;
      spawnParticle(
        new THREE.Vector3().copy(ballBody.position),
        new THREE.Vector3(0, 0.25, 0),
        ELEMENTS[currentElement].trail, 0.4, BALL_R * 2.4
      );
    }

    audio.setRoll(ballBody.position.y < 0.3 ? Math.min(speed / 12, 1) : 0);

    // throw is over: ball reached the pit, stalled out, or something weird
    if (ballBody.position.z < DECK_END - 0.1 || ballBody.position.y < -1.5) ballFinished();
    else if (speed < 0.5) {
      stallTimer += dt;
      if (stallTimer > 0.9) ballFinished();
    } else stallTimer = 0;
    if (bowlTimer > 10) ballFinished();
  } else if (state === State.SETTLING) {
    bowlTimer += dt; // deferred chain/freeze effects still key off this clock
    settleTimer += dt;
    if ((settleTimer > 0.9 && pinsCalm()) || settleTimer > 3.2) tally();
  } else if (state === State.SWEEP) {
    sweepTimer -= dt;
    for (const p of pins) {
      if (p.state === 'sweeping') {
        p.sweepT += dt;
        p.group.position.y += dt * 2.4;
        for (const m of p.mats) {
          m.transparent = true;
          m.opacity = Math.max(1 - p.sweepT / 0.55, 0);
        }
      }
    }
    if (sweepTimer <= 0) finishSweep();
  }

  // deferred elemental effects
  if (state === State.BOWLING || state === State.SETTLING) {
    while (meltQueue.length) meltPin(meltQueue.shift());
    for (let i = chainQueue.length - 1; i >= 0; i--) {
      if (bowlTimer >= chainQueue[i].at) {
        fireChainStrike(chainQueue[i]);
        chainQueue.splice(i, 1);
      }
    }
    for (let i = freezePending.length - 1; i >= 0; i--) {
      if (bowlTimer >= freezePending[i].at) {
        freezePin(freezePending[i].pin);
        freezePending.splice(i, 1);
      }
    }
  }

  // sync visuals with physics
  ballMesh.position.copy(ballBody.position);
  ballMesh.quaternion.copy(ballBody.quaternion);
  blob.position.set(ballBody.position.x, 0.006, ballBody.position.z);
  blob.visible =
    ballMesh.visible && ballBody.position.y < 0.6 &&
    Math.abs(ballBody.position.x) < LANE_HALF && ballBody.position.z > DECK_END;

  for (const p of pins) {
    if (p.state === 'up' || p.state === 'down') {
      p.group.position.copy(p.body.position);
      p.group.quaternion.copy(p.body.quaternion);
    }
  }

  if (targetPin && lockMarker.visible) {
    lockMarker.position.set(
      targetPin.group.position.x,
      0.62 + Math.sin(clock.elapsedTime * 5) * 0.03,
      targetPin.group.position.z
    );
  }

  aimGroup.position.x = aimX;
  chevMat.opacity = 0.35 + 0.25 * Math.sin(clock.elapsedTime * 4);

  updateMelts(dt);
  updateParticles(dt);
  updateBolts(dt);
  updateFlashes(dt);
  updateCamera(dt);
  renderer.render(scene, camera);
}

/* ============================== boot ===================================== */
function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 300));

// keep iOS from scrolling, zooming, or long-press-selecting the game
document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

buildEnvironment();
buildPhysicsStatics();
buildElementBar();
spawnPins();
resetBall();
applyElement();
updateHUD();
updateHint();
showToast(`${ELEMENTS[currentElement].emoji} ${ELEMENTS[currentElement].desc}`);
tick();
