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
import { QUALITY } from "@/core/engine/quality.js";
import { BaseWorldSystem } from "@/core/engine/system.js";
import { getGroundHeightOnly } from "@/core/math/terrain-height.js";

export interface ParticleEffects {
  update: (dt: number, nightIntensity?: number) => void;
  spawnHoofDust: (x: number, y: number, z: number, intensity?: number) => void;
  spawnBloodPool: (x: number, y: number, z: number) => void;
  spawnFootprint: (x: number, y: number, z: number, rotY: number, isMud: boolean, isLeft: boolean) => void;
}

let sharedBloodTex: THREE.CanvasTexture | null = null;
function getBloodPoolTexture(): THREE.CanvasTexture {
  if (sharedBloodTex) return sharedBloodTex;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.save();
  ctx.translate(64, 64);
  ctx.beginPath();
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r = 44 + Math.sin(a * 3) * 7 + Math.cos(a * 5 + 1) * 5;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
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

function makeFadeGradient(r: number, g: number, b: number, alpha: number): Gradient {
  return new Gradient(
    [[new QVector3(r, g, b), 0], [new QVector3(r, g, b), 1]],
    [[alpha, 0], [alpha * 0.7, 0.4], [0, 1]]
  );
}

let sharedFootprintTex: THREE.CanvasTexture | null = null;
function getFootprintTexture(): THREE.CanvasTexture {
  if (sharedFootprintTex) return sharedFootprintTex;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  // Boot front sole
  ctx.beginPath();
  ctx.ellipse(32, 42, 16, 28, 0, 0, Math.PI * 2);
  ctx.fill();
  // Boot heel
  ctx.beginPath();
  ctx.ellipse(32, 94, 13, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  sharedFootprintTex = new THREE.CanvasTexture(c);
  sharedFootprintTex.colorSpace = THREE.SRGBColorSpace;
  return sharedFootprintTex;
}

interface HoofSprite {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  age: number;
  life: number;
  vx: number;
  vy: number;
  vz: number;
  maxScale: number;
}

class ParticleEffectsSystem extends BaseWorldSystem implements ParticleEffects {
  private readonly batchRenderer = new BatchedRenderer();
  private readonly campFire: ParticleSystem;
  private readonly campLight: THREE.PointLight;
  private readonly bloodPools: Array<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; age: number; maxScale: number }> = [];
  private readonly bloodGeo: THREE.PlaneGeometry;
  private readonly hoofSprites: HoofSprite[] = [];
  private readonly footprints: Array<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; age: number; baseOpacity: number }> = [];
  private footprintCursor = 0;
  private hoofCursor = 0;
  private dustCooldown = 0;
  private fireTime = 0;

  constructor(private readonly scene: THREE.Scene) {
    super();
    scene.add(this.batchRenderer);

    const dustCanvas = document.createElement("canvas");
    dustCanvas.width = 256;
    dustCanvas.height = 256;
    const tex = new THREE.CanvasTexture(dustCanvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const dustImg = new Image();
    dustImg.onload = () => {
      const ctx = dustCanvas.getContext("2d");
      if (ctx) { ctx.clearRect(0, 0, 256, 256); ctx.drawImage(dustImg, 0, 0, 256, 256); tex.needsUpdate = true; }
    };
    dustImg.src = "/ui/dust-puff.png";

    const baseMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.NormalBlending });

    // 1. Ambient drifting desert sand dust
    const dustRate = QUALITY.tier === "low" ? 4 : QUALITY.tier === "medium" ? 8 : 14;
    const ambientDust = new ParticleSystem({
      duration: 8, looping: true, startLife: new IntervalValue(4.0, 7.5), startSpeed: new IntervalValue(0.6, 1.4),
      startSize: new IntervalValue(0.18, 0.55), startColor: new ConstantColor(new QVector4(0.88, 0.74, 0.54, 0.24)),
      worldSpace: true, emissionOverTime: new ConstantValue(dustRate), shape: new SphereEmitter({ radius: 22, thickness: 1 }),
      material: baseMat, renderMode: RenderMode.BillBoard,
      behaviors: [new ColorOverLife(makeFadeGradient(0.9, 0.76, 0.56, 0.26))],
    });
    ambientDust.emitter.position.set(10, 2.2, 0);
    ambientDust.emitter.rotation.y = Math.PI * 0.35;
    scene.add(ambientDust.emitter);
    this.batchRenderer.addSystem(ambientDust);

    // 2. Chimney smoke wisps over town roofs
    if (QUALITY.tier !== "low") {
      for (const [cx, cy, cz] of [[1.5, 8.2, -8.0], [18.5, 7.8, 4.0]] as const) {
        const smoke = new ParticleSystem({
          duration: 6, looping: true, startLife: new IntervalValue(3.5, 5.5), startSpeed: new IntervalValue(0.45, 0.9),
          startSize: new IntervalValue(0.45, 0.85), startColor: new ConstantColor(new QVector4(0.75, 0.72, 0.68, 0.22)),
          worldSpace: true, emissionOverTime: new ConstantValue(2.5), shape: new ConeEmitter({ radius: 0.25, angle: 0.28 }),
          material: baseMat, renderMode: RenderMode.BillBoard,
          behaviors: [
            new SizeOverLife(new PiecewiseBezier([[new Bezier(1, 1.6, 2.2, 2.8), 0]])),
            new ColorOverLife(makeFadeGradient(0.78, 0.75, 0.72, 0.22)),
          ],
        });
        smoke.emitter.position.set(cx, cy, cz);
        smoke.emitter.rotation.x = -Math.PI / 2;
        scene.add(smoke.emitter);
        this.batchRenderer.addSystem(smoke);
      }
    }

    // 3. Night campfire
    const campX = 12.2, campZ = 22.5, campY = getGroundHeightOnly(campX, campZ);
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
    this.campLight = new THREE.PointLight(0xff7b29, 0, 14, 1.8);
    this.campLight.position.set(0, 0.55, 0);
    campGroup.add(this.campLight);
    scene.add(campGroup);

    const fireMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.campFire = new ParticleSystem({
      duration: 4, looping: true, startLife: new IntervalValue(0.45, 1.05), startSpeed: new IntervalValue(0.6, 1.4),
      startSize: new IntervalValue(0.22, 0.52), startColor: new ConstantColor(new QVector4(1.0, 0.55, 0.15, 0.9)),
      worldSpace: true, emissionOverTime: new ConstantValue(QUALITY.tier === "low" ? 6 : 14),
      shape: new ConeEmitter({ radius: 0.22, angle: 0.22 }), material: fireMat, renderMode: RenderMode.BillBoard,
      behaviors: [
        new SizeOverLife(new PiecewiseBezier([[new Bezier(1.0, 0.7, 0.35, 0.05), 0]])),
        new ColorOverLife(makeFadeGradient(1.0, 0.42, 0.08, 0.88)),
      ],
    });
    this.campFire.emitter.position.set(campX, campY + 0.16, campZ);
    this.campFire.emitter.rotation.x = -Math.PI / 2;
    scene.add(this.campFire.emitter);
    this.batchRenderer.addSystem(this.campFire);

    this.bloodGeo = new THREE.PlaneGeometry(1.5, 1.5);
    this.bloodGeo.rotateX(-Math.PI / 2);

    // 4. Pooled THREE.Sprite hoof/footstep dust puffs using /ui/dust-puff.png
    const hoofDustTex = new THREE.TextureLoader().load("/ui/dust-puff.png");
    hoofDustTex.colorSpace = THREE.SRGBColorSpace;
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.SpriteMaterial({ map: hoofDustTex, color: 0xe6c89c, transparent: true, opacity: 0, depthWrite: false });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      scene.add(sprite);
      this.hoofSprites.push({ sprite, mat, age: 99, life: 0.85, vx: 0, vy: 0.4, vz: 0, maxScale: 1.4 });
    }

    // 5. Pooled boot footprints (mud & dry sand)
    const fpGeo = new THREE.PlaneGeometry(0.22, 0.42);
    fpGeo.rotateX(-Math.PI / 2);
    const fpTex = getFootprintTexture();
    for (let i = 0; i < 40; i++) {
      const mat = new THREE.MeshStandardMaterial({
        map: fpTex, transparent: true, opacity: 0, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -4,
      });
      const mesh = new THREE.Mesh(fpGeo, mat);
      mesh.visible = false;
      mesh.receiveShadow = true;
      mesh.renderOrder = 2;
      scene.add(mesh);
      this.footprints.push({ mesh, mat, age: 99, baseOpacity: 0.55 });
    }
  }

  public spawnBloodPool = (x: number, y: number, z: number): void => {
    const mat = new THREE.MeshStandardMaterial({
      map: getBloodPoolTexture(), transparent: true, opacity: 0.9, roughness: 0.18, metalness: 0.05,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    });
    const mesh = new THREE.Mesh(this.bloodGeo, mat);
    mesh.position.set(x, y + 0.03, z);
    mesh.rotation.y = Math.random() * Math.PI * 2;
    mesh.scale.setScalar(0.12);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.bloodPools.push({ mesh, mat, age: 0, maxScale: 0.85 + Math.random() * 0.35 });
  };

  public spawnHoofDust = (x: number, y: number, z: number, intensity = 1): void => {
    if (this.dustCooldown > 0) return;
    const p = this.hoofSprites[this.hoofCursor++ % this.hoofSprites.length]!;
    p.age = 0;
    p.life = 0.75 + Math.random() * 0.35;
    p.vx = (Math.random() - 0.5) * 0.6;
    p.vy = 0.35 + Math.random() * 0.35;
    p.vz = (Math.random() - 0.5) * 0.6;
    p.maxScale = 1.0 + Math.min(1.2, intensity * 0.55);
    p.mat.rotation = Math.random() * Math.PI * 2;
    p.mat.opacity = 0.82;
    p.sprite.position.set(x + (Math.random() - 0.5) * 0.25, y + 0.22, z + (Math.random() - 0.5) * 0.25);
    p.sprite.scale.setScalar(0.35);
    p.sprite.visible = true;
    this.dustCooldown = Math.max(0.07, 0.14 / Math.max(0.5, intensity));
  };

  public spawnFootprint = (x: number, y: number, z: number, rotY: number, isMud: boolean, isLeft: boolean): void => {
    const fp = this.footprints[this.footprintCursor++ % this.footprints.length]!;
    const side = (isLeft ? 1 : -1) * 0.13;
    const fx = x + Math.cos(rotY) * side;
    const fz = z - Math.sin(rotY) * side;
    const fy = Math.max(y, getGroundHeightOnly(fx, fz)) + 0.055;
    fp.mesh.position.set(fx, fy, fz);
    fp.mesh.rotation.y = rotY + Math.PI;
    fp.mat.color.setHex(isMud ? 0x1c1008 : 0x5a3c20);
    fp.mat.roughness = isMud ? 0.2 : 0.92;
    fp.baseOpacity = isMud ? 0.85 : 0.58;
    fp.mat.opacity = fp.baseOpacity;
    fp.age = 0;
    fp.mesh.visible = true;
  };

  public update(dt: number, nightIntensity = 0): void {
    if (this.dustCooldown > 0) this.dustCooldown -= dt;
    this.fireTime += dt;
    const fireOn = nightIntensity > 0.15;
    this.campFire.emitter.visible = fireOn;
    this.campLight.intensity = fireOn
      ? nightIntensity * (2.6 + Math.sin(this.fireTime * 11) * 0.45 + Math.sin(this.fireTime * 19) * 0.25)
      : 0;

    for (let i = this.bloodPools.length - 1; i >= 0; i--) {
      const bp = this.bloodPools[i]!;
      bp.age += dt;
      const grow = Math.min(1, bp.age / 2.6);
      bp.mesh.scale.setScalar(0.12 + (bp.maxScale - 0.12) * (1 - (1 - grow) * (1 - grow)));
      if (bp.age > 45) {
        bp.mat.opacity = Math.max(0, 0.9 * (1 - (bp.age - 45) / 5.0));
        if (bp.age >= 50) {
          this.scene.remove(bp.mesh);
          bp.mat.dispose();
          this.bloodPools.splice(i, 1);
        }
      }
    }

    for (let i = 0; i < this.hoofSprites.length; i++) {
      const p = this.hoofSprites[i]!;
      if (!p.sprite.visible) continue;
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) {
        p.sprite.visible = false;
        p.mat.opacity = 0;
      } else {
        p.sprite.position.x += p.vx * dt;
        p.sprite.position.y += p.vy * dt;
        p.sprite.position.z += p.vz * dt;
        p.sprite.scale.setScalar(0.35 + (p.maxScale - 0.35) * t);
        p.mat.opacity = (1 - t) * (1 - t) * 0.82;
      }
    }

    for (let i = 0; i < this.footprints.length; i++) {
      const fp = this.footprints[i]!;
      if (!fp.mesh.visible) continue;
      fp.age += dt;
      if (fp.age > 9) {
        fp.mat.opacity = Math.max(0, fp.baseOpacity * (1 - (fp.age - 9) / 3));
        if (fp.age >= 12) fp.mesh.visible = false;
      }
    }

    this.batchRenderer.update(dt);
  }
}

export const initParticleEffects = (scene: THREE.Scene): ParticleEffects => new ParticleEffectsSystem(scene);
