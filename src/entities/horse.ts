import * as THREE from "three";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { getModelsManifest, loadGLTF } from "@/environment/assets.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import { assembleModularCharacter, getRandomHatUrl } from "@/entities/npc/modular.js";
import { CollisionWorld, type SeparableEntity } from "@/core/collision.js";
import { CrowdWorld } from "@/core/crowd.js";
import type { NPCController } from "@/entities/npc/controller.js";
import { QUALITY } from "@/core/quality.js";

const HORSE_DATA_URL = "/models/horse_data.json";
const TARGET_HEIGHT = 1.62;

interface HorseSpawn {
  pos: [number, number];
  rotY: number;
  rider?: boolean;
  dismount?: boolean;
  speed?: number;
  hitchPos?: [number, number, number];
  patrol?: [number, number][];
}

interface HorseDataPayload {
  spawns: HorseSpawn[];
}

interface ReinStrip {
  mesh: THREE.Mesh;
  posAttr: THREE.BufferAttribute;
  fromBone: THREE.Object3D;
  toBone?: THREE.Object3D;
  toWorldPos?: THREE.Vector3;
}

const OVERLAY_BONE_NAMES = [
  "neck_01_014",
  "neck_02_015",
  "neck_03_016",
  "neck_04_017",
  "neck_05_018",
  "head_019",
  "jaw_020",
  "ear_01_l_051",
  "ear_01_r_055",
] as const;

interface HorseInstance {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  overlayMixer: THREE.AnimationMixer;
  overlayBones: THREE.Object3D[];
  overlayBaseQuats: THREE.Quaternion[];
  overlayActions: THREE.AnimationAction[];
  activeOverlay: THREE.AnimationAction | null;
  overlayCooldown: number;
  saddleBone?: THREE.Object3D;
  riderRoot?: THREE.Group;
  riderMixer?: THREE.AnimationMixer;
  riderRideAction?: THREE.AnimationAction;
  riderIdleAction?: THREE.AnimationAction;
  canDismount?: boolean;
  dismounted?: boolean;
  mountState?: "mounted" | "dismounted" | "mounting" | "dismounting";
  mountT?: number;
  reins?: ReinStrip[];
  idleAction: THREE.AnimationAction | null;
  walkAction: THREE.AnimationAction | null;
  baseYOffset: number;
  model: THREE.Object3D;
  patrol?: [number, number][];
  speed: number;
  curSpeed: number;
  waypointIdx: number;
  pauseTimer: number;
  phase: number;
}

const _saddlePos = new THREE.Vector3();
const _aPos = new THREE.Vector3();
const _cPos = new THREE.Vector3();
const _curDir = new THREE.Vector3();
const _tgtDir = new THREE.Vector3();
const _dQ = new THREE.Quaternion();
const _pQ = new THREE.Quaternion();
const _bQ = new THREE.Quaternion();
const _rStart = new THREE.Vector3();
const _rEnd = new THREE.Vector3();
const _rPt = new THREE.Vector3();
const _rTan = new THREE.Vector3();
const _rSide = new THREE.Vector3();
const _rUp = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function applyHorseGallop(h: HorseInstance, weight: number): void {
  const m = h.model;
  if (weight <= 0.005) {
    m.position.y = h.baseYOffset;
    return;
  }
  const p = h.phase * 1.15;
  // Smooth C1-continuous suspension bounce scaled by continuous gallop weight
  m.position.y = h.baseYOffset + (0.5 + 0.5 * Math.sin(p)) * 0.10 * weight;

  const spine = m.getObjectByName("spine_02_010");
  const pelvis = m.getObjectByName("pelvis_08");
  if (spine) spine.rotation.z += Math.sin(p) * 0.11 * weight;
  if (pelvis) pelvis.rotation.z -= Math.sin(p) * 0.09 * weight;

  // Front legs (smooth lead-lag)
  const fL = Math.sin(p);
  const fR = Math.sin(p - 0.5);
  const fKneeL = 0.5 - 0.5 * fL;
  const fKneeR = 0.5 - 0.5 * fR;
  const uArmL = m.getObjectByName("upperarm_l_0204");
  const lArmL = m.getObjectByName("lowerarm_l_0205");
  const uArmR = m.getObjectByName("upperarm_r_0270");
  const lArmR = m.getObjectByName("lowerarm_r_0271");
  if (uArmL) uArmL.rotation.z += fL * 0.48 * weight;
  if (lArmL) lArmL.rotation.z += fKneeL * fKneeL * 0.72 * weight;
  if (uArmR) uArmR.rotation.z += fR * 0.48 * weight;
  if (lArmR) lArmR.rotation.z += fKneeR * fKneeR * 0.72 * weight;

  // Hind legs (180 deg out of phase, smooth tuck & push)
  const hL = Math.sin(p + Math.PI);
  const hR = Math.sin(p + Math.PI - 0.5);
  const hTuckL = 0.5 + 0.5 * hL;
  const hTuckR = 0.5 + 0.5 * hR;
  const uLegL = m.getObjectByName("upperleg_l_0405");
  const lLegL = m.getObjectByName("lowerleg_l_0406");
  const uLegR = m.getObjectByName("upperleg_r_0474");
  const lLegR = m.getObjectByName("lowerleg_r_0475");
  if (uLegL) uLegL.rotation.z += hL * 0.52 * weight;
  if (lLegL) lLegL.rotation.z -= hTuckL * hTuckL * 0.55 * weight;
  if (uLegR) uLegR.rotation.z += hR * 0.52 * weight;
  if (lLegR) lLegR.rotation.z -= hTuckR * hTuckR * 0.55 * weight;

  const neck = m.getObjectByName("neck_01_014");
  const tail = m.getObjectByName("tail_01_0367");
  if (neck) neck.rotation.z -= (0.10 + Math.sin(p) * 0.08) * weight;
  if (tail) tail.rotation.z += (0.30 + Math.sin(p * 2) * 0.06) * weight;
}

function updateHorseOverlay(h: HorseInstance, dt: number): void {
  if (h.overlayActions.length === 0) return;

  if (h.activeOverlay) {
    // Snapshot base Horse_Idle bone rotations before overlayMixer overwrites them
    for (let i = 0; i < h.overlayBones.length; i++) {
      h.overlayBaseQuats[i]!.copy(h.overlayBones[i]!.quaternion);
    }

    h.overlayMixer.update(dt);

    const dur = h.activeOverlay.getClip().duration;
    const t = h.activeOverlay.time;
    const fade = Math.min(0.75, dur * 0.28);
    const w = smoothstep(t / fade) * smoothstep((dur - t) / fade);

    // Smoothly slerp between base Horse_Idle and Blender GLB overlay (zero snap!)
    for (let i = 0; i < h.overlayBones.length; i++) {
      const bone = h.overlayBones[i]!;
      bone.quaternion.slerpQuaternions(h.overlayBaseQuats[i]!, bone.quaternion, w);
    }

    if (!h.activeOverlay.isRunning()) {
      h.activeOverlay.stop();
      h.activeOverlay = null;
      h.overlayCooldown = 1.8 + Math.random() * 2.8;
    }
    return;
  }

  h.overlayCooldown -= dt;
  if (h.overlayCooldown <= 0) {
    const next = h.overlayActions[Math.floor(Math.random() * h.overlayActions.length)]!;
    next.reset().setLoop(THREE.LoopOnce, 1);
    next.clampWhenFinished = false;
    next.play();
    h.activeOverlay = next;
  }
}

let sharedRopeMaterial: THREE.MeshStandardMaterial | null = null;

function getRopeMaterial(): THREE.MeshStandardMaterial {
  if (sharedRopeMaterial) return sharedRopeMaterial;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#4d2c15";
  ctx.fillRect(0, 0, 64, 64);
  // Diagonal braided rope/leather strands
  ctx.strokeStyle = "#7a4a24";
  ctx.lineWidth = 5;
  for (let i = -64; i < 128; i += 12) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 64, 64);
    ctx.stroke();
  }
  ctx.strokeStyle = "#2b1608";
  ctx.lineWidth = 2;
  for (let i = -64; i < 128; i += 12) {
    ctx.beginPath();
    ctx.moveTo(i + 5, 0);
    ctx.lineTo(i + 69, 64);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  sharedRopeMaterial = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.85,
    metalness: 0.05,
  });
  return sharedRopeMaterial;
}

const REIN_SEGMENTS = 8;
const REIN_SIDES = 4;
const REIN_RADIUS = 0.007;

function createReinStrip(fromBone: THREE.Object3D, toBone?: THREE.Object3D, toWorldPos?: THREE.Vector3): ReinStrip {
  const ringCount = REIN_SEGMENTS + 1;
  const vertCount = ringCount * REIN_SIDES;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i < ringCount; i++) {
    const v = i / REIN_SEGMENTS;
    for (let j = 0; j < REIN_SIDES; j++) {
      const idx = i * REIN_SIDES + j;
      uvs[idx * 2] = j / REIN_SIDES;
      uvs[idx * 2 + 1] = v;
    }
  }
  for (let i = 0; i < REIN_SEGMENTS; i++) {
    for (let j = 0; j < REIN_SIDES; j++) {
      const jNext = (j + 1) % REIN_SIDES;
      const a = i * REIN_SIDES + j;
      const b = i * REIN_SIDES + jNext;
      const c = (i + 1) * REIN_SIDES + j;
      const d = (i + 1) * REIN_SIDES + jNext;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", posAttr);
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  const mesh = new THREE.Mesh(geo, getRopeMaterial());
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return { mesh, posAttr, fromBone, toBone, toWorldPos };
}

function updateReinStrip(horseRoot: THREE.Object3D, rein: ReinStrip): void {
  rein.fromBone.getWorldPosition(_rStart);
  if (rein.toBone) {
    rein.toBone.getWorldPosition(_rEnd);
  } else if (rein.toWorldPos) {
    _rEnd.copy(rein.toWorldPos);
  } else {
    return;
  }
  horseRoot.worldToLocal(_rStart);
  horseRoot.worldToLocal(_rEnd);

  _rTan.subVectors(_rEnd, _rStart);
  const len = _rTan.length();
  if (len < 1e-4) return;
  _rTan.divideScalar(len);
  _rSide.crossVectors(_rTan, _worldUp);
  if (_rSide.lengthSq() < 1e-5) _rSide.set(1, 0, 0);
  else _rSide.normalize();
  _rUp.crossVectors(_rSide, _rTan).normalize();

  const sag = Math.min(0.14, len * 0.16);
  const arr = rein.posAttr.array as Float32Array;
  for (let i = 0; i <= REIN_SEGMENTS; i++) {
    const t = i / REIN_SEGMENTS;
    _rPt.lerpVectors(_rStart, _rEnd, t);
    _rPt.y -= 4 * t * (1 - t) * sag;
    for (let j = 0; j < REIN_SIDES; j++) {
      const ang = (j / REIN_SIDES) * Math.PI * 2;
      const ca = Math.cos(ang) * REIN_RADIUS;
      const sa = Math.sin(ang) * REIN_RADIUS;
      const off = (i * REIN_SIDES + j) * 3;
      arr[off] = _rPt.x + _rSide.x * ca + _rUp.x * sa;
      arr[off + 1] = _rPt.y + _rSide.y * ca + _rUp.y * sa;
      arr[off + 2] = _rPt.z + _rSide.z * ca + _rUp.z * sa;
    }
  }
  rein.posAttr.needsUpdate = true;
  rein.mesh.geometry.computeVertexNormals();
}

function aimRiderBone(
  root: THREE.Object3D,
  bone: THREE.Object3D | undefined,
  child: THREE.Object3D | undefined,
  x: number,
  y: number,
  z: number
): void {
  if (!bone || !child) return;
  bone.parent?.updateWorldMatrix(true, false);
  bone.updateWorldMatrix(true, true);
  bone.getWorldPosition(_aPos);
  child.getWorldPosition(_cPos);
  _curDir.subVectors(_cPos, _aPos);
  if (_curDir.lengthSq() < 1e-6) return;
  _curDir.normalize();
  _tgtDir.set(x, y, z).normalize().applyQuaternion(root.quaternion);
  _dQ.setFromUnitVectors(_curDir, _tgtDir);
  bone.getWorldQuaternion(_bQ);
  bone.parent?.getWorldQuaternion(_pQ);
  _pQ.invert();
  bone.quaternion.copy(_pQ).multiply(_dQ).multiply(_bQ);
}

function poseRider(horseRoot: THREE.Object3D, riderRoot: THREE.Object3D, phase: number, isWalking: boolean, gallop: number): void {
  const stride = isWalking ? Math.sin(phase) : Math.sin(phase * 0.35) * 0.25;
  const bounce = isWalking ? Math.sin(phase * 2) : Math.sin(phase * 0.5) * 0.2;
  const handY = -0.34 + bounce * (0.045 + gallop * 0.025);
  const handZ = 0.93 + stride * 0.035;

  // Subtle torso lean & sway synced with horse stride (smoothly leans forward into gallop)
  const spine = riderRoot.getObjectByName("Spine_02");
  if (spine) {
    const baseLean = isWalking ? 0.08 + gallop * 0.20 : 0.03;
    spine.rotation.x += baseLean + bounce * (0.035 + gallop * 0.025);
    spine.rotation.z += stride * 0.03;
  }

  // Legs: hug saddle sides & tuck calves/boots cleanly into the stirrups
  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftUpLeg_063"), riderRoot.getObjectByName("LeftLeg_064"), 0.46, -0.58, 0.67);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightUpLeg_068"), riderRoot.getObjectByName("RightLeg_069"), -0.46, -0.58, 0.67);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftLeg_064"), riderRoot.getObjectByName("LeftFoot_065"), -0.14, -0.97, -0.18);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightLeg_069"), riderRoot.getObjectByName("RightFoot_070"), 0.14, -0.97, -0.18);

  // Arms: elbows tucked naturally, hands follow horse head/reins rhythmically
  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftArm_013"), riderRoot.getObjectByName("LeftForeArm_014"), 0.22, -0.80, 0.56);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftForeArm_014"), riderRoot.getObjectByName("LeftHand_017"), -0.14, handY, handZ);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightArm_039"), riderRoot.getObjectByName("RightForeArm_040"), -0.22, -0.80, 0.56);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightForeArm_040"), riderRoot.getObjectByName("RightHand_043"), 0.14, handY, handZ);
}

export interface HorseSystem {
  update: (dt: number, npcs?: readonly NPCController[]) => void;
  getEntities: () => readonly SeparableEntity[];
}

async function attachRider(
  horseRoot: THREE.Group,
  charIndex: number,
  rideClip: THREE.AnimationClip | null,
  idleClip: THREE.AnimationClip | null
): Promise<{
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  rideAction?: THREE.AnimationAction;
  idleAction?: THREE.AnimationAction;
} | undefined> {
  const manifest = await getModelsManifest();
  const charUrl = manifest.npc.characters[charIndex % manifest.npc.characters.length];
  if (!charUrl) return undefined;

  const npcModel = await assembleModularCharacter({
    modelUrl: charUrl,
    accessoryUrl: await getRandomHatUrl(),
  });

  npcModel.root.scale.setScalar(0.83);
  npcModel.root.position.set(0, 0.42, 0.04);
  npcModel.root.rotation.set(0, 0, 0);
  horseRoot.add(npcModel.root);

  const rideAction = rideClip ? npcModel.mixer.clipAction(rideClip) : undefined;
  const idleAction = idleClip ? npcModel.mixer.clipAction(idleClip) : undefined;
  rideAction?.play();
  return { root: npcModel.root, mixer: npcModel.mixer, rideAction, idleAction };
}

export function initHorses(scene: THREE.Scene): HorseSystem {
  const horses: HorseInstance[] = [];
  const horseEntities: SeparableEntity[] = [];

  Promise.all([
    getModelsManifest(),
    fetch(HORSE_DATA_URL).then((r) => (r.ok ? (r.json() as Promise<HorseDataPayload>) : { spawns: [] })),
  ])
    .then(async ([manifest, data]) => {
      const horseUrl = manifest.animals?.["horse"];
      if (!horseUrl || data.spawns.length === 0) return;

      const [gltf, rideGltf, npcIdleGltf, drinkGltf, lookGltf, nodGltf] = await Promise.all([
        loadGLTF(horseUrl),
        manifest.animations.npc["ride_001"] ? loadGLTF(manifest.animations.npc["ride_001"]) : Promise.resolve(null),
        manifest.animations.npc["idle_001"] ? loadGLTF(manifest.animations.npc["idle_001"]) : Promise.resolve(null),
        manifest.animations.horse["drink_001"] ? loadGLTF(`${manifest.animations.horse["drink_001"]}?v=4`) : Promise.resolve(null),
        manifest.animations.horse["look_001"] ? loadGLTF(`${manifest.animations.horse["look_001"]}?v=4`) : Promise.resolve(null),
        manifest.animations.horse["nod_001"] ? loadGLTF(`${manifest.animations.horse["nod_001"]}?v=4`) : Promise.resolve(null),
      ]);

      const count = Math.min(
        data.spawns.length,
        QUALITY.tier === "low" ? 5 : QUALITY.tier === "medium" ? 6 : data.spawns.length
      );

      const baseBox = new THREE.Box3().setFromObject(gltf.scene);
      const rawHeight = baseBox.max.y - baseBox.min.y;
      const normScale = rawHeight > 0.001 ? TARGET_HEIGHT / rawHeight : 0.01;
      const yOffset = -baseBox.min.y * normScale;

      const idleClip = gltf.animations.find((a) => /idle/i.test(a.name)) ?? gltf.animations[0] ?? null;
      const walkClip = gltf.animations.find((a) => /walk/i.test(a.name)) ?? null;
      const rideClip = rideGltf?.animations?.[0] ?? null;
      const npcIdleClip = npcIdleGltf?.animations?.[0] ?? null;
      const drinkClip = drinkGltf?.animations?.[0] ?? null;
      const lookClip = lookGltf?.animations?.[0] ?? null;
      const nodClip = nodGltf?.animations?.[0] ?? null;

      for (let i = 0; i < count; i++) {
        const cfg = data.spawns[i]!;
        const model = SkeletonUtils.clone(gltf.scene);
        model.scale.setScalar(normScale);
        model.position.y = yOffset;
        model.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            child.castShadow = QUALITY.tier !== "low";
            child.receiveShadow = true;
            child.frustumCulled = true;
          }
        });

        const root = new THREE.Group();
        root.name = `Horse_${i + 1}`;
        const gy = getGroundHeightOnly(cfg.pos[0], cfg.pos[1]);
        root.position.set(cfg.pos[0], gy, cfg.pos[1]);
        root.rotation.y = cfg.rotY;
        root.add(model);
        scene.add(root);

        const mixer = new THREE.AnimationMixer(model);
        const idleAction = idleClip ? mixer.clipAction(idleClip) : null;
        const walkAction = walkClip ? mixer.clipAction(walkClip) : null;

        const isPatrol = Boolean(cfg.patrol?.length && walkAction);
        const speed = cfg.speed ?? 1.65;
        if (isPatrol && walkAction) {
          walkAction.timeScale = speed > 3.0 ? 1.0 : speed / 1.65;
          walkAction.setEffectiveWeight(speed > 3.0 ? 0.25 : 1.0);
          walkAction.play();
        } else if (idleAction) {
          idleAction.time = Math.random() * (idleClip?.duration ?? 1);
          idleAction.play();
        }

        const saddleBone = model.getObjectByName("spine_02_010") ?? model.getObjectByName("spine_03_011") ?? undefined;
        const rider = cfg.rider ? await attachRider(root, i, rideClip, npcIdleClip).catch(() => undefined) : undefined;
        let reins: ReinStrip[] | undefined;
        const headBone = model.getObjectByName("head_019");
        const bitL = model.getObjectByName("reins_04_l_067") ?? headBone;
        const bitR = model.getObjectByName("reins_04_r_070") ?? headBone;
        if (rider) {
          const handL = rider.root.getObjectByName("LeftHandMiddle1_026") ?? rider.root.getObjectByName("LeftHand_017");
          const handR = rider.root.getObjectByName("RightHandMiddle1_052") ?? rider.root.getObjectByName("RightHand_043");
          if (bitL && bitR && handL && handR) {
            const leftRein = createReinStrip(bitL, handL);
            const rightRein = createReinStrip(bitR, handR);
            root.add(leftRein.mesh, rightRein.mesh);
            reins = [leftRein, rightRein];
          }
        } else if (cfg.hitchPos && bitL) {
          const hitchGroundY = getGroundHeightOnly(cfg.hitchPos[0], cfg.hitchPos[2]);
          const hitchWorld = new THREE.Vector3(cfg.hitchPos[0], hitchGroundY + cfg.hitchPos[1], cfg.hitchPos[2]);
          const leadRope = createReinStrip(bitL, undefined, hitchWorld);
          root.add(leadRope.mesh);
          reins = [leadRope];
        }

        if (!cfg.patrol?.length) {
          // Register parked horse footprint in CollisionWorld so NPCs never walk through it
          const halfX = 0.75;
          const halfZ = 1.15;
          const isSide = Math.abs(Math.sin(cfg.rotY)) > 0.7;
          const rx = isSide ? halfZ : halfX;
          const rz = isSide ? halfX : halfZ;
          CollisionWorld.getInstance().addBox(
            new THREE.Box3(
              new THREE.Vector3(cfg.pos[0] - rx, gy, cfg.pos[1] - rz),
              new THREE.Vector3(cfg.pos[0] + rx, gy + TARGET_HEIGHT, cfg.pos[1] + rz)
            )
          );
        }

        const overlayMixer = new THREE.AnimationMixer(model);
        const overlayBones = OVERLAY_BONE_NAMES
          .map((n) => model.getObjectByName(n))
          .filter((b): b is THREE.Object3D => Boolean(b));
        const overlayBaseQuats = overlayBones.map(() => new THREE.Quaternion());
        const overlayActions: THREE.AnimationAction[] = [];
        if (cfg.hitchPos && drinkClip) {
          overlayActions.push(overlayMixer.clipAction(drinkClip));
          overlayActions.push(overlayMixer.clipAction(drinkClip)); // higher weight for drinking at trough
        }
        if (lookClip) overlayActions.push(overlayMixer.clipAction(lookClip));
        if (nodClip) overlayActions.push(overlayMixer.clipAction(nodClip));

        let activeOverlay: THREE.AnimationAction | null = null;
        if (i === 1 && cfg.hitchPos && overlayActions[0]) {
          activeOverlay = overlayActions[0];
          activeOverlay.setLoop(THREE.LoopOnce, 1).play();
        }

        const horseInst: HorseInstance = {
          root,
          mixer,
          overlayMixer,
          overlayBones,
          overlayBaseQuats,
          overlayActions,
          activeOverlay,
          overlayCooldown: 0.6 + Math.random() * 2.4,
          saddleBone,
          riderRoot: rider?.root,
          riderMixer: rider?.mixer,
          riderRideAction: rider?.rideAction,
          riderIdleAction: rider?.idleAction,
          canDismount: cfg.dismount,
          dismounted: false,
          mountState: "mounted",
          mountT: 0,
          reins,
          idleAction,
          walkAction,
          baseYOffset: yOffset,
          model,
          patrol: cfg.patrol,
          speed,
          curSpeed: 0,
          waypointIdx: 0,
          pauseTimer: 0,
          phase: Math.random() * Math.PI * 2,
        };
        horses.push(horseInst);
        if (cfg.patrol?.length) {
          horseEntities.push({
            id: root.name,
            getPosition: () => root.position,
            model: { root },
            radius: 1.05,
            fixed: true,
          });
          CrowdWorld.getInstance().registerAgent({
            id: root.name,
            getPosition: () => root.position,
            getTarget: () => {
              if (horseInst.pauseTimer > 0) return null;
              const wp = cfg.patrol![horseInst.waypointIdx]!;
              return new THREE.Vector3(wp[0], 0, wp[1]);
            },
            params: {
              radius: 0.72,
              height: 1.8,
              maxSpeed: speed,
              maxAcceleration: 4.5,
              separationWeight: 2.0,
            },
          });
        } else {
          // Register parked horse as a stationary CrowdAgent so patrol horses & NPCs route around it
          CrowdWorld.getInstance().registerAgent({
            id: root.name,
            getPosition: () => root.position,
            params: {
              radius: 0.78,
              height: 1.8,
              maxSpeed: 0,
              maxAcceleration: 0,
              separationWeight: 2.5,
            },
          });
        }
      }
    })
    .catch((err) => console.warn("[Horses] Failed to load horse model:", err));

  function update(dt: number, npcs?: readonly NPCController[]): void {
    for (let i = 0; i < horses.length; i++) {
      const h = horses[i]!;
      const isWalking = Boolean(h.patrol?.length && h.pauseTimer <= 0);
      const gallop = isWalking ? smoothstep((h.curSpeed - 2.0) / 1.8) : 0;
      h.phase += dt * (isWalking ? 5.2 + gallop * 2.3 : 1.8);
      h.mixer.timeScale = isWalking ? Math.max(0.45, Math.min(1.4, h.curSpeed / 1.65)) : 1.0;
      if (isWalking && h.walkAction) h.walkAction.setEffectiveWeight(1 - 0.75 * gallop);
      h.mixer.update(dt);
      applyHorseGallop(h, gallop);
      if (!isWalking) updateHorseOverlay(h, dt);
      // Smooth arc transition for mount / dismount (no 1-frame teleport)
      if (h.riderRoot && (h.mountState === "mounting" || h.mountState === "dismounting")) {
        const prevT = h.mountT ?? 0;
        const nextT = Math.min(1, prevT + dt / 0.75);
        h.mountT = nextT;
        const k = smoothstep(nextT);
        const p = h.mountState === "dismounting" ? k : 1 - k;
        const hop = Math.sin(k * Math.PI) * 0.25;
        h.riderRoot.position.set(
          0.92 * p,
          0.42 * (1 - p) + hop,
          0.04 * (1 - p) + 0.1 * p
        );
        h.riderRoot.rotation.set(0, -Math.PI * 0.4 * p, 0);
        if (nextT >= 1) {
          h.mountState = h.mountState === "dismounting" ? "dismounted" : "mounted";
          h.dismounted = h.mountState === "dismounted";
        }
      } else if (h.riderRoot && h.saddleBone && !h.dismounted) {
        h.saddleBone.getWorldPosition(_saddlePos);
        h.root.worldToLocal(_saddlePos);
        const bob = isWalking ? Math.sin(h.phase * 2) * (0.018 + gallop * 0.014) : Math.sin(h.phase * 0.5) * 0.006;
        h.riderRoot.position.set(_saddlePos.x, _saddlePos.y - 0.60 + bob, _saddlePos.z + 0.03);
      }
      if (h.riderMixer) {
        h.riderMixer.timeScale = h.mountState !== "mounted" ? 1.0 : isWalking ? 1.15 + gallop * 0.65 : 0.45;
        h.riderMixer.update(dt);
      }
      if (h.riderRoot && h.mountState === "mounted") {
        poseRider(h.root, h.riderRoot, h.phase, isWalking, gallop);
      }
      if (h.reins) {
        for (let r = 0; r < h.reins.length; r++) {
          updateReinStrip(h.root, h.reins[r]!);
        }
      }

      // NPCs yield/pause AND horse slows down in crowds (two-way reaction)
      let crowdFactor = 1.0;
      if (npcs && npcs.length > 0 && isWalking) {
        const avoidDist = 6.0;
        const avoidDistSq = avoidDist * avoidDist;
        const hx = h.root.position.x;
        const hz = h.root.position.z;
        const fwdX = Math.sin(h.root.rotation.y);
        const fwdZ = Math.cos(h.root.rotation.y);

        for (let j = 0; j < npcs.length; j++) {
          const npc = npcs[j]!;
          if (!npc.model?.root.visible || npc.getState() === "INDOORS") continue;
          const np = npc.getPosition();
          const ndx = np.x - hx;
          const ndz = np.z - hz;
          const dSq = ndx * ndx + ndz * ndz;

          if (dSq > 1e-4 && dSq < avoidDistSq) {
            const d = Math.sqrt(dSq);
            const dot = (ndx * fwdX + ndz * fwdZ) / d;
            if (dot > 0.35) {
              if (!CrowdWorld.getInstance().isReady()) {
                if (!npc.isPaused()) npc.pause(0.6);
                npc.faceTarget(h.root.position, 0.6);
              }
              crowdFactor = Math.min(crowdFactor, Math.max(0.25, (d - 1.5) / (avoidDist - 1.5)));
            }
          }
        }
      }

      if (!h.patrol || h.patrol.length === 0) continue;

      const crowd = CrowdWorld.getInstance();
      const horseAgent = crowd.getAgent(h.root.name);

      if (h.pauseTimer > 0) {
        crowd.stopAgent(h.root.name);
        h.pauseTimer -= dt;
        if (h.pauseTimer <= 0) {
          if (h.mountState === "dismounted" && h.riderRoot) {
            h.mountState = "mounting";
            h.mountT = 0;
            h.riderIdleAction?.fadeOut(0.4);
            h.riderRideAction?.reset().fadeIn(0.4).play();
            continue;
          }
          if (h.mountState === "mounting") continue;
          const nextWp = h.patrol[h.waypointIdx]!;
          crowd.setTarget(h.root.name, new THREE.Vector3(nextWp[0], 0, nextWp[1]));
          h.idleAction?.fadeOut(0.35);
          h.walkAction?.reset().fadeIn(0.35).play();
        }
        continue;
      }

      const target = h.patrol[h.waypointIdx]!;
      const dx = target[0] - h.root.position.x;
      const dz = target[1] - h.root.position.z;
      const dist = Math.hypot(dx, dz);

      if (dist < (horseAgent ? 1.15 : 0.6)) {
        h.curSpeed = 0;
        crowd.stopAgent(h.root.name);
        h.waypointIdx = (h.waypointIdx + 1) % h.patrol.length;
        const isTownStop = h.canDismount && h.waypointIdx === 2;
        h.pauseTimer = isTownStop ? 7.5 + Math.random() * 3.5 : 3.5 + Math.random() * 4.0;
        h.walkAction?.fadeOut(0.35);
        h.idleAction?.reset().fadeIn(0.35).play();
        if (isTownStop && h.riderRoot && h.mountState === "mounted") {
          h.mountState = "dismounting";
          h.mountT = 0;
          h.riderRideAction?.fadeOut(0.4);
          h.riderIdleAction?.reset().fadeIn(0.4).play();
        }
      } else if (horseAgent) {
        const approachFactor = Math.max(0.35, Math.min(1.0, dist / 4.0));
        horseAgent.maxSpeed = Math.max(0.6, h.speed * crowdFactor * approachFactor);
        const ap = horseAgent.position();
        const av = horseAgent.velocity();
        h.root.position.set(ap.x, getGroundHeightOnly(ap.x, ap.z), ap.z);
        const spd = Math.hypot(av.x, av.z);
        h.curSpeed += (spd - h.curSpeed) * Math.min(1, 5.0 * dt);
        if (spd > 0.12) {
          const targetAngle = Math.atan2(av.x, av.z);
          let diff = targetAngle - h.root.rotation.y;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const maxTurn = 2.6 * dt;
          h.root.rotation.y += Math.max(-maxTurn, Math.min(maxTurn, diff * 4.5 * dt));
        }
      } else {
        const targetAngle = Math.atan2(dx, dz);
        let diff = targetAngle - h.root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const maxTurn = 2.4 * dt;
        h.root.rotation.y += Math.max(-maxTurn, Math.min(maxTurn, diff * 4.0 * dt));

        // Smooth speed blend: open road -> gallop, turns / crowds / near stop -> walk
        const turnFactor = Math.max(0.35, Math.cos(diff));
        const approachFactor = Math.max(0.35, Math.min(1.0, dist / 4.0));
        const targetSpeed = h.speed * turnFactor * crowdFactor * approachFactor;
        h.curSpeed += (targetSpeed - h.curSpeed) * Math.min(1, 3.0 * dt);
        const step = Math.min(dist, h.curSpeed * dt);
        h.root.position.x += Math.sin(h.root.rotation.y) * step;
        h.root.position.z += Math.cos(h.root.rotation.y) * step;
        h.root.position.y = getGroundHeightOnly(h.root.position.x, h.root.position.z);
      }
    }
  }

  return { update, getEntities: () => horseEntities };
}
