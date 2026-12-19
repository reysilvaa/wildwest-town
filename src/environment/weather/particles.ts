import * as THREE from "three";
import {
  BatchedRenderer,
  Bezier,
  ColorOverLife,
  ConeEmitter,
  ConstantColor,
  ConstantValue,
  Gradient,
  IntervalValue,
  ParticleSystem,
  PiecewiseBezier,
  RenderMode,
  SizeOverLife,
  SphereEmitter,
  Vector3 as QVector3,
  Vector4 as QVector4,
} from "three.quarks";
import { QUALITY } from "@/core/quality.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";

export interface ParticleEffects {
  update: (dt: number, nightIntensity?: number) => void;
  spawnHoofDust: (x: number, y: number, z: number, intensity?: number) => void;
  spawnBloodPool: (x: number, y: number, z: number) => void;
}

let sharedBloodTex: THREE.CanvasTexture | null = null;
function getBloodPoolTexture(): THREE.CanvasTexture {
  if (sharedBloodTex) return sharedBloodTex;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  // Organic irregular puddle silhouette
  ctx.save();
  ctx.translate(64, 64);
  ctx.beginPath();
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r = 44 + Math.sin(a * 3) * 7 + Math.cos(a * 5 + 1) * 5;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  const grad = ctx.createRadialGradient(0, 0, 6, 0, 0, 56);
  grad.addColorStop(0, "rgba(75, 4, 6, 0.96)");
  grad.addColorStop(0.65, "rgba(115, 10, 12, 0.88)");
  grad.addColorStop(1, "rgba(95, 8, 10, 0)");
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  sharedBloodTex = new THREE.CanvasTexture(c);
  sharedBloodTex.colorSpace = THREE.SRGBColorSpace;
  return sharedBloodTex;
}

function createSoftParticleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, "rgba(255,255,255,0.95)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.45)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFadeGradient(r: number, g: number, b: number, alpha: number): Gradient {
  return new Gradient(
    [
      [new QVector3(r, g, b), 0],
      [new QVector3(r, g, b), 1],
    ],
    [
      [alpha, 0],
      [alpha * 0.7, 0.4],
      [0, 1],
    ]
  );
}

/**
 * GPU-batched particle effects powered by three.quarks:
 * - Ambient desert dust motes drifting down Main Street
 * - Gentle chimney smoke wisps rising over town roofs
 * - Dynamic hoof dust puffs kicked up behind moving horses
 */
export function initParticleEffects(scene: THREE.Scene): ParticleEffects {
  const batchRenderer = new BatchedRenderer();
  scene.add(batchRenderer);

  const tex = createSoftParticleTexture();
  const baseMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  // 1. Ambient drifting desert sand dust along Main Street
  const dustRate = QUALITY.tier === "low" ? 4 : QUALITY.tier === "medium" ? 8 : 14;
  const ambientDust = new ParticleSystem({
    duration: 8,
    looping: true,
    startLife: new IntervalValue(4.0, 7.5),
    startSpeed: new IntervalValue(0.6, 1.4),
    startSize: new IntervalValue(0.18, 0.55),
    startColor: new ConstantColor(new QVector4(0.88, 0.74, 0.54, 0.24)),
    worldSpace: true,
    emissionOverTime: new ConstantValue(dustRate),
    shape: new SphereEmitter({ radius: 22, thickness: 1 }),
    material: baseMat,
    renderMode: RenderMode.BillBoard,
    behaviors: [new ColorOverLife(makeFadeGradient(0.9, 0.76, 0.56, 0.26))],
  });
  ambientDust.emitter.position.set(10, 2.2, 0);
  ambientDust.emitter.rotation.y = Math.PI * 0.35;
  scene.add(ambientDust.emitter);
  batchRenderer.addSystem(ambientDust);

  // 2. Chimney smoke wisps over town roofs (disabled on low tier to keep fillrate lean)
  if (QUALITY.tier !== "low") {
    const chimneySpots: [number, number, number][] = [
      [1.5, 8.2, -8.0],
      [18.5, 7.8, 4.0],
    ];
    for (const [cx, cy, cz] of chimneySpots) {
      const smoke = new ParticleSystem({
        duration: 6,
        looping: true,
        startLife: new IntervalValue(3.5, 5.5),
        startSpeed: new IntervalValue(0.45, 0.9),
        startSize: new IntervalValue(0.45, 0.85),
        startColor: new ConstantColor(new QVector4(0.75, 0.72, 0.68, 0.22)),
        worldSpace: true,
        emissionOverTime: new ConstantValue(2.5),
        shape: new ConeEmitter({ radius: 0.25, angle: 0.28 }),
        material: baseMat,
        renderMode: RenderMode.BillBoard,
        behaviors: [
          new SizeOverLife(new PiecewiseBezier([[new Bezier(1, 1.6, 2.2, 2.8), 0]])),
          new ColorOverLife(makeFadeGradient(0.78, 0.75, 0.72, 0.22)),
        ],
      });
      smoke.emitter.position.set(cx, cy, cz);
      smoke.emitter.rotation.x = -Math.PI / 2;
      scene.add(smoke.emitter);
      batchRenderer.addSystem(smoke);
    }
  }

  // 3. Pooled hoof dust burst emitter repositioned on demand behind moving horses
  const hoofDust = new ParticleSystem({
    duration: 0.4,
    looping: false,
    autoDestroy: false,
    startLife: new IntervalValue(0.55, 1.15),
    startSpeed: new IntervalValue(0.35, 1.05),
    startSize: new IntervalValue(0.28, 0.62),
    startColor: new ConstantColor(new QVector4(0.82, 0.68, 0.48, 0.42)),
    worldSpace: true,
    emissionOverTime: new ConstantValue(0),
    emissionBursts: [
      {
        time: 0,
        count: new ConstantValue(QUALITY.tier === "low" ? 1 : 3),
        cycle: 1,
        interval: 0.01,
        probability: 1,
      },
    ],
    shape: new SphereEmitter({ radius: 0.28, thickness: 1 }),
    material: baseMat,
    renderMode: RenderMode.BillBoard,
    behaviors: [
      new SizeOverLife(new PiecewiseBezier([[new Bezier(0.6, 1.2, 1.6, 2.0), 0]])),
      new ColorOverLife(makeFadeGradient(0.82, 0.68, 0.48, 0.42)),
    ],
  });
  hoofDust.pause();
  scene.add(hoofDust.emitter);
  batchRenderer.addSystem(hoofDust);

  // 4. Night campfire on open desert sand clearing (stone ring + crossed logs + flickering light + fire)
  const campX = 12.2;
  const campZ = 22.5;
  const campY = getGroundHeightOnly(campX, campZ);
  const campGroup = new THREE.Group();
  campGroup.position.set(campX, campY, campZ);
  const logMat = new THREE.MeshStandardMaterial({ color: 0x3b2414, roughness: 0.95 });
  const logGeo = new THREE.CylinderGeometry(0.055, 0.065, 0.85, 5);
  for (let i = 0; i < 4; i++) {
    const log = new THREE.Mesh(logGeo, logMat);
    log.rotation.z = Math.PI / 2 - 0.28;
    log.rotation.y = (i / 4) * Math.PI * 2 + 0.3;
    log.position.y = 0.09;
    campGroup.add(log);
  }
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x574c44, roughness: 0.92 });
  const stoneGeo = new THREE.DodecahedronGeometry(0.11, 0);
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2;
    const stone = new THREE.Mesh(stoneGeo, stoneMat);
    stone.position.set(Math.cos(ang) * 0.44, 0.06, Math.sin(ang) * 0.44);
    stone.scale.set(1.1, 0.75, 1.0);
    campGroup.add(stone);
  }
  const campLight = new THREE.PointLight(0xff7b29, 0, 14, 1.8);
  campLight.position.set(0, 0.55, 0);
  campGroup.add(campLight);
  scene.add(campGroup);

  const fireMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const campFire = new ParticleSystem({
    duration: 4,
    looping: true,
    startLife: new IntervalValue(0.45, 1.05),
    startSpeed: new IntervalValue(0.6, 1.4),
    startSize: new IntervalValue(0.22, 0.52),
    startColor: new ConstantColor(new QVector4(1.0, 0.55, 0.15, 0.9)),
    worldSpace: true,
    emissionOverTime: new ConstantValue(QUALITY.tier === "low" ? 6 : 14),
    shape: new ConeEmitter({ radius: 0.22, angle: 0.22 }),
    material: fireMat,
    renderMode: RenderMode.BillBoard,
    behaviors: [
      new SizeOverLife(new PiecewiseBezier([[new Bezier(1.0, 0.7, 0.35, 0.05), 0]])),
      new ColorOverLife(makeFadeGradient(1.0, 0.42, 0.08, 0.88)),
    ],
  });
  campFire.emitter.position.set(campX, campY + 0.16, campZ);
  campFire.emitter.rotation.x = -Math.PI / 2;
  scene.add(campFire.emitter);
  batchRenderer.addSystem(campFire);

  const bloodPools: Array<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; age: number; maxScale: number }> = [];
  const bloodGeo = new THREE.PlaneGeometry(1.5, 1.5);
  bloodGeo.rotateX(-Math.PI / 2);

  function spawnBloodPool(x: number, y: number, z: number): void {
    const mat = new THREE.MeshStandardMaterial({
      map: getBloodPoolTexture(),
      transparent: true,
      opacity: 0.9,
      roughness: 0.18,
      metalness: 0.05,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const mesh = new THREE.Mesh(bloodGeo, mat);
    mesh.position.set(x, y + 0.03, z);
    mesh.rotation.y = Math.random() * Math.PI * 2;
    mesh.scale.setScalar(0.12);
    mesh.receiveShadow = true;
    scene.add(mesh);
    bloodPools.push({ mesh, mat, age: 0, maxScale: 0.85 + Math.random() * 0.35 });
  }

  let dustCooldown = 0;
  let fireTime = 0;

  function spawnHoofDust(x: number, y: number, z: number, intensity = 1): void {
    if (dustCooldown > 0) return;
    hoofDust.emitter.position.set(x, y + 0.15, z);
    hoofDust.restart();
    dustCooldown = Math.max(0.08, 0.16 / Math.max(0.5, intensity));
  }

  function update(dt: number, nightIntensity = 0): void {
    if (dustCooldown > 0) dustCooldown -= dt;
    fireTime += dt;
    const fireOn = nightIntensity > 0.15;
    campFire.emitter.visible = fireOn;
    campLight.intensity = fireOn
      ? nightIntensity * (2.6 + Math.sin(fireTime * 11) * 0.45 + Math.sin(fireTime * 19) * 0.25)
      : 0;

    // Expand blood pools smoothly over 2.6s, linger, then fade out after 14s
    for (let i = bloodPools.length - 1; i >= 0; i--) {
      const bp = bloodPools[i]!;
      bp.age += dt;
      const grow = Math.min(1, bp.age / 2.6);
      const ease = 1 - (1 - grow) * (1 - grow);
      bp.mesh.scale.setScalar(0.12 + (bp.maxScale - 0.12) * ease);
      if (bp.age > 45) {
        bp.mat.opacity = Math.max(0, 0.9 * (1 - (bp.age - 45) / 5.0));
        if (bp.age >= 50) {
          scene.remove(bp.mesh);
          bp.mat.dispose();
          bloodPools.splice(i, 1);
        }
      }
    }

    batchRenderer.update(dt);
  }

  return { update, spawnHoofDust, spawnBloodPool };
}
