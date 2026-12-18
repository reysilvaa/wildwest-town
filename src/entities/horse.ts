import * as THREE from "three";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { getModelsManifest, loadGLTF } from "@/environment/assets.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import { assembleModularCharacter, getRandomHatUrl } from "@/entities/npc/modular.js";
import { CollisionWorld, type SeparableEntity } from "@/core/collision.js";
import { QUALITY } from "@/core/quality.js";

const HORSE_DATA_URL = "/models/horse_data.json";
const TARGET_HEIGHT = 1.62;

interface HorseSpawn {
  pos: [number, number];
  rotY: number;
  rider?: boolean;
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
  reins?: ReinStrip[];
  idleAction: THREE.AnimationAction | null;
  walkAction: THREE.AnimationAction | null;
  patrol?: [number, number][];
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

function poseRider(horseRoot: THREE.Object3D, riderRoot: THREE.Object3D, phase: number, isWalking: boolean): void {
  const stride = isWalking ? Math.sin(phase) : Math.sin(phase * 0.35) * 0.25;
  const bounce = isWalking ? Math.sin(phase * 2) : Math.sin(phase * 0.5) * 0.2;
  const handY = -0.34 + bounce * 0.045;
  const handZ = 0.93 + stride * 0.035;

  // Subtle torso lean & sway synced with horse stride
  const spine = riderRoot.getObjectByName("Spine_02");
  if (spine) {
    spine.rotation.x += (isWalking ? 0.08 : 0.03) + bounce * 0.035;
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
  update: (dt: number, npcs?: readonly SeparableEntity[]) => void;
}

async function attachRider(
  horseRoot: THREE.Group,
  charIndex: number,
  rideClip: THREE.AnimationClip | null
): Promise<{ root: THREE.Group; mixer: THREE.AnimationMixer } | undefined> {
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

  if (rideClip) {
    const action = npcModel.mixer.clipAction(rideClip);
    action.play();
  }
  return { root: npcModel.root, mixer: npcModel.mixer };
}

export function initHorses(scene: THREE.Scene): HorseSystem {
  const horses: HorseInstance[] = [];

  Promise.all([
    getModelsManifest(),
    fetch(HORSE_DATA_URL).then((r) => (r.ok ? (r.json() as Promise<HorseDataPayload>) : { spawns: [] })),
  ])
    .then(async ([manifest, data]) => {
      const horseUrl = manifest.animals?.["horse"];
      if (!horseUrl || data.spawns.length === 0) return;

      const [gltf, rideGltf, drinkGltf, lookGltf, nodGltf] = await Promise.all([
        loadGLTF(horseUrl),
        manifest.animations.npc["ride_001"] ? loadGLTF(manifest.animations.npc["ride_001"]) : Promise.resolve(null),
        manifest.animations.horse["drink_001"] ? loadGLTF(manifest.animations.horse["drink_001"]) : Promise.resolve(null),
        manifest.animations.horse["look_001"] ? loadGLTF(manifest.animations.horse["look_001"]) : Promise.resolve(null),
        manifest.animations.horse["nod_001"] ? loadGLTF(manifest.animations.horse["nod_001"]) : Promise.resolve(null),
      ]);

      const count = Math.min(
        data.spawns.length,
        QUALITY.tier === "low" ? 4 : QUALITY.tier === "medium" ? 6 : data.spawns.length
      );

      const baseBox = new THREE.Box3().setFromObject(gltf.scene);
      const rawHeight = baseBox.max.y - baseBox.min.y;
      const normScale = rawHeight > 0.001 ? TARGET_HEIGHT / rawHeight : 0.01;
      const yOffset = -baseBox.min.y * normScale;

      const idleClip = gltf.animations.find((a) => /idle/i.test(a.name)) ?? gltf.animations[0] ?? null;
      const walkClip = gltf.animations.find((a) => /walk/i.test(a.name)) ?? null;
      const rideClip = rideGltf?.animations?.[0] ?? null;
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
        if (isPatrol && walkAction) {
          walkAction.play();
        } else if (idleAction) {
          idleAction.time = Math.random() * (idleClip?.duration ?? 1);
          idleAction.play();
        }

        const saddleBone = model.getObjectByName("spine_02_010") ?? model.getObjectByName("spine_03_011") ?? undefined;
        const rider = cfg.rider ? await attachRider(root, i, rideClip).catch(() => undefined) : undefined;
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

        horses.push({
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
          reins,
          idleAction,
          walkAction,
          patrol: cfg.patrol,
          waypointIdx: 0,
          pauseTimer: 0,
          phase: Math.random() * Math.PI * 2,
        });
      }
    })
    .catch((err) => console.warn("[Horses] Failed to load horse model:", err));

  function update(dt: number, npcs?: readonly SeparableEntity[]): void {
    const speed = 1.65;
    for (let i = 0; i < horses.length; i++) {
      const h = horses[i]!;
      const isWalking = Boolean(h.patrol?.length && h.pauseTimer <= 0);
      h.phase += dt * (isWalking ? 5.2 : 1.8);
      h.mixer.update(dt);
      if (!isWalking) {
        updateHorseOverlay(h, dt);
      }
      if (h.riderRoot && h.saddleBone) {
        h.saddleBone.getWorldPosition(_saddlePos);
        h.root.worldToLocal(_saddlePos);
        const bob = isWalking ? Math.sin(h.phase * 2) * 0.018 : Math.sin(h.phase * 0.5) * 0.006;
        h.riderRoot.position.set(_saddlePos.x, _saddlePos.y - 0.60 + bob, _saddlePos.z + 0.03);
      }
      if (h.riderMixer) {
        h.riderMixer.timeScale = isWalking ? 1.15 : 0.45;
        h.riderMixer.update(dt);
      }
      if (h.riderRoot) {
        poseRider(h.root, h.riderRoot, h.phase, isWalking);
      }
      if (h.reins) {
        for (let r = 0; r < h.reins.length; r++) {
          updateReinStrip(h.root, h.reins[r]!);
        }
      }

      // Dynamic separation between moving/parked horses and NPCs so they never clip through each other
      if (npcs && npcs.length > 0) {
        const minSep = 1.85;
        const minSepSq = minSep * minSep;
        const hx = h.root.position.x;
        const hz = h.root.position.z;
        for (let j = 0; j < npcs.length; j++) {
          const npc = npcs[j]!;
          if (!npc.model?.root.visible) continue;
          const np = npc.getPosition();
          const ndx = np.x - hx;
          const ndz = np.z - hz;
          const dSq = ndx * ndx + ndz * ndz;
          if (dSq > 1e-4 && dSq < minSepSq) {
            const d = Math.sqrt(dSq);
            const push = (minSep - d) * 0.65;
            np.x += (ndx / d) * push;
            np.z += (ndz / d) * push;
            npc.model.root.position.x = np.x;
            npc.model.root.position.z = np.z;
          }
        }
      }

      if (!h.patrol || h.patrol.length === 0) continue;

      if (h.pauseTimer > 0) {
        h.pauseTimer -= dt;
        if (h.pauseTimer <= 0) {
          h.idleAction?.fadeOut(0.35);
          h.walkAction?.reset().fadeIn(0.35).play();
        }
        continue;
      }

      const target = h.patrol[h.waypointIdx]!;
      const dx = target[0] - h.root.position.x;
      const dz = target[1] - h.root.position.z;
      const dist = Math.hypot(dx, dz);

      if (dist < 0.6) {
        h.waypointIdx = (h.waypointIdx + 1) % h.patrol.length;
        h.pauseTimer = 3.5 + Math.random() * 4.0;
        h.walkAction?.fadeOut(0.35);
        h.idleAction?.reset().fadeIn(0.35).play();
      } else {
        const step = Math.min(dist, speed * dt);
        h.root.position.x += (dx / dist) * step;
        h.root.position.z += (dz / dist) * step;
        h.root.position.y = getGroundHeightOnly(h.root.position.x, h.root.position.z);

        const targetAngle = Math.atan2(dx, dz);
        let diff = targetAngle - h.root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        h.root.rotation.y += diff * Math.min(1, 4.0 * dt);
      }
    }
  }

  return { update };
}
