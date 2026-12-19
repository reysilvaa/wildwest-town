import * as THREE from "three";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { getModelsManifest, loadGLTF } from "@/environment/assets.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import { assembleModularCharacter, getRandomHatUrl } from "@/entities/npc/modular.js";
import { CollisionWorld } from "@/core/collision.js";
import { createNPCRagdoll, type NPCRagdoll } from "@/core/ragdoll.js";
import { isPressed } from "@/control/keyboard.js";
import { CrowdWorld } from "@/core/crowd.js";
import type { NPCController } from "@/entities/npc/controller.js";
import type { NPCModel } from "@/entities/npc/modular.js";
import { QUALITY } from "@/core/quality.js";
import { createReinStrip, updateReinStrip, type ReinStrip } from "@/entities/horse/reins.js";
import {
  applyHorseGallop,
  cacheHorseBones,
  cacheRiderBones,
  OVERLAY_BONE_NAMES,
  poseRider,
  poseRiderMountDismount,
  smoothstep,
  updateHorseOverlay,
  type HorseAnimState,
  type RiderBones,
} from "@/entities/horse/animation.js";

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

interface HorseInstance extends HorseAnimState {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  saddleBone?: THREE.Object3D;
  riderRoot?: THREE.Group;
  riderBones?: RiderBones;
  riderMixer?: THREE.AnimationMixer;
  riderRideAction?: THREE.AnimationAction;
  riderIdleAction?: THREE.AnimationAction;
  riderRagdoll?: NPCRagdoll | null;
  riderDead?: boolean;
  canDismount?: boolean;
  mountState: "mounted" | "dismounted" | "mounting" | "dismounting";
  mountT?: number;
  reins?: ReinStrip[];
  idleAction: THREE.AnimationAction | null;
  walkAction: THREE.AnimationAction | null;
  patrol?: [number, number][];
  speed: number;
  curSpeed: number;
  waypointIdx: number;
  pauseTimer: number;
  stuckTimer: number;
}

export interface HorseSystem {
  update: (dt: number, npcs?: readonly NPCController[]) => void;
  getRiders: () => readonly NPCController[];
  getPositions: () => THREE.Vector3[];
  togglePlayerMount: (refPos: THREE.Vector3, riderModel?: NPCModel) => boolean;
  getPlayerHorsePose: () => { position: THREE.Vector3; rotationY: number; speed: number } | null;
}

const RIDER_NAMES = ["Marshal Vance", "Ranger Cole", "Scout Boone", "Sheriff Garrett", "Deputy Harlan"];

const _saddlePos = new THREE.Vector3();

async function attachRider(
  horseRoot: THREE.Group,
  charIndex: number,
  rideClip: THREE.AnimationClip | null,
  idleClip: THREE.AnimationClip | null
) {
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
  const portraitUrl = charUrl.replace("/characters/", "/portraits/").replace(/\.glb$/i, ".png");
  return {
    root: npcModel.root,
    mixer: npcModel.mixer,
    animations: npcModel.animations,
    rideAction,
    idleAction,
    portraitUrl,
  };
}

export interface HorseSystemOptions {
  onHoofDust?: (x: number, y: number, z: number, intensity: number) => void;
  camera?: THREE.Camera;
  onHoovesUpdate?: (closestDist: number, speed: number) => void;
}

export function initHorses(scene: THREE.Scene, options: HorseSystemOptions = {}): HorseSystem {
  const horses: HorseInstance[] = [];
  const riders: NPCController[] = [];
  let sharedRideClip: THREE.AnimationClip | null = null;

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
      sharedRideClip = rideGltf?.animations?.[0] ?? null;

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
          overlayActions.push(overlayMixer.clipAction(drinkClip), overlayMixer.clipAction(drinkClip));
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
          riderBones: rider ? cacheRiderBones(rider.root) : undefined,
          riderMixer: rider?.mixer,
          riderRideAction: rider?.rideAction,
          riderIdleAction: rider?.idleAction,
          canDismount: cfg.dismount,
          mountState: "mounted",
          mountT: 0,
          reins,
          idleAction,
          walkAction,
          baseYOffset: yOffset,
          model,
          bones: cacheHorseBones(model),
          patrol: cfg.patrol,
          speed,
          curSpeed: 0,
          waypointIdx: 0,
          pauseTimer: 0,
          stuckTimer: 0,
          phase: Math.random() * Math.PI * 2,
        };
        horses.push(horseInst);

        if (rider) {
          const riderId = `horse_rider_${i + 1}`;
          root.userData.npcId = riderId;
          riders.push({
            id: riderId,
            name: RIDER_NAMES[riders.length % RIDER_NAMES.length] ?? `Rider ${i + 1}`,
            model: {
              root,
              mixer: rider.mixer,
              animations: rider.animations,
              update: () => {},
            },
            update: () => {},
            getState: () => (horseInst.riderDead ? "DEAD" : horseInst.mountState === "dismounted" ? "IDLE" : horseInst.pauseTimer > 0 ? "ACTIVITY" : "WALK"),
            getCurrentActivity: () =>
              horseInst.mountState === "dismounted"
                ? "Resting by Horse"
                : horseInst.curSpeed > 2.2
                  ? "Galloping Patrol"
                  : "Riding Patrol",
            getPosition: () => root.position,
            getPortraitUrl: () => rider.portraitUrl,
            getZone: () => "center",
            getCurrentBuilding: () => null,
            teleport: (x, y, z) => root.position.set(x, y, z),
            faceTarget: () => {},
            pause: (dur) => {
              horseInst.pauseTimer = Math.max(horseInst.pauseTimer, dur);
            },
            knockdown: (_dur = 6.5, impulseDir) => {
              if (!horseInst.riderRoot || horseInst.riderDead) return;
              horseInst.riderDead = true;
              horseInst.mountState = "dismounted";
              horseInst.pauseTimer = 6.5;
              const wp = horseInst.riderRoot.getWorldPosition(new THREE.Vector3());
              const wq = horseInst.riderRoot.getWorldQuaternion(new THREE.Quaternion());
              // Push rider clear off the side of the horse so ragdoll never clips into horse body
              const sideX = Math.cos(horseInst.root.rotation.y) * 1.15;
              const sideZ = -Math.sin(horseInst.root.rotation.y) * 1.15;
              const outDir = impulseDir
                ? impulseDir.clone().add(new THREE.Vector3(sideX, 0.25, sideZ)).normalize()
                : new THREE.Vector3(sideX, 0.25, sideZ).normalize();
              scene.add(horseInst.riderRoot);
              horseInst.riderRoot.position.set(wp.x + sideX, getGroundHeightOnly(wp.x + sideX, wp.z + sideZ), wp.z + sideZ);
              horseInst.riderRoot.quaternion.copy(wq);
              horseInst.riderMixer?.stopAllAction();
              void createNPCRagdoll(horseInst.riderRoot, outDir).then((rg) => {
                if (horseInst.riderDead && rg) horseInst.riderRagdoll = rg;
                else rg?.dispose();
              });
            },
            setStandoffPose: () => {},
            arriveFromGate: () => {},
            isPaused: () => horseInst.pauseTimer > 0,
          });
        }

        if (cfg.patrol?.length) {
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

  let playerHorse: HorseInstance | null = null;
  let attachedPlayerRider: { model: NPCModel; prevParent: THREE.Object3D; prevScale: THREE.Vector3; prevRiderRoot?: THREE.Group } | null = null;

  function togglePlayerMount(refPos: THREE.Vector3, riderModel?: NPCModel): boolean {
    if (playerHorse) {
      if (attachedPlayerRider) {
        const { model, prevParent, prevScale, prevRiderRoot } = attachedPlayerRider;
        if (sharedRideClip) model.mixer.clipAction(sharedRideClip).stop();
        const idleClip = model.animations.get("Idle");
        if (idleClip) model.mixer.clipAction(idleClip).reset().play();
        prevParent.add(model.root);
        model.root.scale.copy(prevScale);
        const dx = playerHorse.root.position.x + 1.25;
        const dz = playerHorse.root.position.z;
        model.root.position.set(dx, getGroundHeightOnly(dx, dz), dz);
        model.root.rotation.set(0, playerHorse.root.rotation.y, 0);
        playerHorse.riderRoot = prevRiderRoot;
        if (prevRiderRoot) prevRiderRoot.visible = true;
        playerHorse.riderBones = prevRiderRoot ? cacheRiderBones(prevRiderRoot) : undefined;
        attachedPlayerRider = null;
      }
      playerHorse.curSpeed = 0;
      playerHorse.walkAction?.fadeOut(0.25);
      playerHorse.idleAction?.reset().fadeIn(0.25).play();
      playerHorse = null;
      return false;
    }
    let best: HorseInstance | null = null;
    let bestDist = 22;
    for (let i = 0; i < horses.length; i++) {
      const h = horses[i]!;
      const d = h.root.position.distanceTo(refPos);
      const score = h.riderRoot ? d + 3 : d;
      if (score < bestDist) {
        bestDist = score;
        best = h;
      }
    }
    if (!best) return false;
    playerHorse = best;
    CrowdWorld.getInstance().stopAgent(best.root.name);
    best.pauseTimer = 0;
    if (riderModel) {
      const prevParent = riderModel.root.parent ?? scene;
      const prevScale = riderModel.root.scale.clone();
      const prevRiderRoot = best.riderRoot;
      if (prevRiderRoot) prevRiderRoot.visible = false;
      best.root.add(riderModel.root);
      riderModel.root.scale.setScalar(0.83);
      riderModel.root.position.set(0, 0.42, 0.04);
      riderModel.root.rotation.set(0, 0, 0);
      if (sharedRideClip) {
        riderModel.mixer.stopAllAction();
        riderModel.mixer.clipAction(sharedRideClip).reset().play();
      }
      best.riderRoot = riderModel.root;
      best.riderMixer = riderModel.mixer;
      best.riderBones = cacheRiderBones(riderModel.root);
      best.mountState = "mounted";
      attachedPlayerRider = { model: riderModel, prevParent, prevScale, prevRiderRoot };
    }
    return true;
  }

  function getPlayerHorsePose(): { position: THREE.Vector3; rotationY: number; speed: number } | null {
    if (!playerHorse) return null;
    return {
      position: playerHorse.root.position,
      rotationY: playerHorse.root.rotation.y,
      speed: playerHorse.curSpeed,
    };
  }

  function update(dt: number, npcs?: readonly NPCController[]): void {
    const crowd = CrowdWorld.getInstance();
    let closestMovingDist = Infinity;
    let closestMovingSpeed = 0;

    for (let i = 0; i < horses.length; i++) {
      const h = horses[i]!;
      if (h === playerHorse) {
        const fwd = (isPressed("w") || isPressed("arrowup") ? 1 : 0) - (isPressed("s") || isPressed("arrowdown") ? 1 : 0);
        const turn = (isPressed("a") || isPressed("arrowleft") ? 1 : 0) - (isPressed("d") || isPressed("arrowright") ? 1 : 0);
        const sprint = isPressed("shift");
        const maxSpd = sprint ? 8.2 : 4.2;
        const targetSpd = fwd > 0 ? maxSpd : fwd < 0 ? -2.2 : 0;
        h.curSpeed += (targetSpd - h.curSpeed) * Math.min(1, 5.5 * dt);
        const absSpd = Math.abs(h.curSpeed);

        if (turn !== 0) {
          h.root.rotation.y += turn * (1.85 + Math.min(0.6, absSpd * 0.08)) * dt;
        }
        const targetLean = Math.max(-0.16, Math.min(0.16, turn * (absSpd / 6.0) * 0.16));
        h.model.rotation.z += (targetLean - h.model.rotation.z) * Math.min(1, 6 * dt);

        if (absSpd > 0.05) {
          const col = CollisionWorld.getInstance();
          const px = h.root.position.x, py = h.root.position.y, pz = h.root.position.z;
          const hitNpc = (x: number, z: number) =>
            Boolean(npcs?.some((n) => n.model?.root.visible && Math.hypot(x - n.getPosition().x, z - n.getPosition().z) < 1.0));
          const dx = Math.sin(h.root.rotation.y) * h.curSpeed * dt;
          const dz = Math.cos(h.root.rotation.y) * h.curSpeed * dt;
          const { x: nx, z: nz } = col.moveWithSlide(px, py, pz, dx, dz, 0.75, hitNpc);
          if (nx === px && nz === pz) h.curSpeed = 0;
          h.root.position.set(nx, getGroundHeightOnly(nx, nz), nz);
          if (h.walkAction && !h.walkAction.isRunning()) {
            h.idleAction?.fadeOut(0.2);
            h.walkAction.reset().fadeIn(0.2).play();
          }
          if (absSpd > 1.2 && options.onHoofDust) {
            const backX = h.root.position.x - Math.sin(h.root.rotation.y) * 0.7;
            const backZ = h.root.position.z - Math.cos(h.root.rotation.y) * 0.7;
            options.onHoofDust(backX, h.root.position.y, backZ, Math.min(2.2, absSpd / 2.2));
          }
          closestMovingDist = 0.5;
          closestMovingSpeed = absSpd;
        } else if (h.idleAction && !h.idleAction.isRunning()) {
          h.walkAction?.fadeOut(0.25);
          h.idleAction.reset().fadeIn(0.25).play();
        }

        const isMoving = absSpd > 0.25;
        const gallop = isMoving ? smoothstep((absSpd - 2.4) / 2.8) : 0;
        h.phase += dt * (isMoving ? 5.2 + gallop * 2.8 : 1.8);
        h.mixer.timeScale = isMoving ? Math.max(0.5, Math.min(1.7, absSpd / 1.8)) : 1.0;
        if (isMoving && h.walkAction) h.walkAction.setEffectiveWeight(1 - 0.75 * gallop);
        h.mixer.update(dt);
        applyHorseGallop(h, gallop);
        if (!isMoving) updateHorseOverlay(h, dt);
        // Same seated rider pipeline as autonomous riders
        if (h.riderRoot && h.saddleBone) {
          h.saddleBone.getWorldPosition(_saddlePos);
          h.root.worldToLocal(_saddlePos);
          const bob = isMoving ? Math.sin(h.phase * 2) * (0.018 + gallop * 0.014) : Math.sin(h.phase * 0.5) * 0.006;
          h.riderRoot.position.set(_saddlePos.x, _saddlePos.y - 0.60 + bob, _saddlePos.z + 0.03);
        }
        if (h.riderMixer) {
          h.riderMixer.timeScale = isMoving ? 1.15 + gallop * 0.65 : 0.45;
          h.riderMixer.update(dt);
        }
        if (h.riderRoot && h.riderBones) {
          poseRider(h.root, h.riderBones, h.phase, isMoving, gallop);
        }
        continue;
      }

      const isWalking = Boolean(h.patrol?.length && h.pauseTimer <= 0 && h.mountState === "mounted");
      const gallop = isWalking ? smoothstep((h.curSpeed - 2.0) / 1.8) : 0;
      h.phase += dt * (isWalking ? 5.2 + gallop * 2.3 : 1.8);
      h.mixer.timeScale = isWalking ? Math.max(0.45, Math.min(1.4, h.curSpeed / 1.65)) : 1.0;
      if (isWalking && h.walkAction) h.walkAction.setEffectiveWeight(1 - 0.75 * gallop);
      h.mixer.update(dt);
      applyHorseGallop(h, gallop);
      if (!isWalking) updateHorseOverlay(h, dt);

      // 2-phase biomechanical mount / dismount animation (lean forward + swing right leg over rump + slide down)
      let mountProgress = -1;
      if (h.riderRoot && (h.mountState === "mounting" || h.mountState === "dismounting")) {
        const nextT = Math.min(1, (h.mountT ?? 0) + dt / 1.25);
        h.mountT = nextT;
        mountProgress = h.mountState === "dismounting" ? nextT : 1 - nextT;
        if (nextT >= 1) {
          h.mountState = h.mountState === "dismounting" ? "dismounted" : "mounted";
          if (h.mountState === "dismounted") {
            h.riderRoot.rotation.set(0, 0, 0);
            h.riderRoot.position.y = 0;
          }
        }
      } else if (h.riderRoot && h.saddleBone && h.mountState === "mounted") {
        h.saddleBone.getWorldPosition(_saddlePos);
        h.root.worldToLocal(_saddlePos);
        const bob = isWalking ? Math.sin(h.phase * 2) * (0.018 + gallop * 0.014) : Math.sin(h.phase * 0.5) * 0.006;
        h.riderRoot.position.set(_saddlePos.x, _saddlePos.y - 0.60 + bob, _saddlePos.z + 0.03);
      }
      if (h.riderRagdoll) {
        h.riderRagdoll.update(dt);
      } else {
        if (h.riderMixer) {
          h.riderMixer.timeScale = h.mountState !== "mounted" ? 1.0 : isWalking ? 1.15 + gallop * 0.65 : 0.45;
          h.riderMixer.update(dt);
        }
        if (h.riderRoot && h.riderBones && mountProgress >= 0) {
          poseRiderMountDismount(h.root, h.riderRoot, h.riderBones, mountProgress);
        } else if (h.riderRoot && h.riderBones && h.mountState === "mounted") {
          poseRider(h.root, h.riderBones, h.phase, isWalking, gallop);
        }
      }
      if (h.reins) {
        const showReins = h.mountState === "mounted";
        for (let r = 0; r < h.reins.length; r++) {
          const rein = h.reins[r]!;
          rein.mesh.visible = showReins;
          if (showReins) updateReinStrip(h.root, rein);
        }
      }

      // Crowd speed modulation (horse reins in smoothly when NPCs are ahead)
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
              crowdFactor = Math.min(crowdFactor, Math.max(0.25, (d - 1.5) / (avoidDist - 1.5)));
            }
          }
        }
      }

      if (!h.patrol || h.patrol.length === 0) continue;

      const horseAgent = crowd.getAgent(h.root.name);
      if (h.pauseTimer > 0) {
        crowd.stopAgent(h.root.name);
        if (h.mountState === "mounting") continue;
        h.pauseTimer -= dt;
        if (h.pauseTimer <= 0) {
          if (h.mountState === "dismounted" && h.riderRoot) {
            h.mountState = "mounting";
            h.mountT = 0;
            h.pauseTimer = 0.01; // Hold until mounting finishes, then resume walk & setTarget cleanly
            h.riderIdleAction?.fadeOut(0.4);
            h.riderRideAction?.reset().fadeIn(0.4).play();
            continue;
          }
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
      const agentVel = horseAgent?.velocity();
      const agentSpd = agentVel ? Math.hypot(agentVel.x, agentVel.z) : 0;
      const reachedStop = horseAgent
        ? dist < 1.8 || (dist < 3.5 && agentSpd < 0.08 && h.curSpeed < 0.15)
        : dist < 0.6;

      if (reachedStop) {
        h.curSpeed = 0;
        h.stuckTimer = 0;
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
        if (spd < 0.08) {
          h.stuckTimer += dt;
          if (h.stuckTimer > 2.5) {
            h.stuckTimer = 0;
            h.waypointIdx = (h.waypointIdx + 1) % h.patrol.length;
            const nextWp = h.patrol[h.waypointIdx]!;
            crowd.setTarget(h.root.name, new THREE.Vector3(nextWp[0], 0, nextWp[1]));
          }
        } else {
          h.stuckTimer = 0;
        }
        if (spd > 0.8 && options.onHoofDust) {
          const backX = h.root.position.x - Math.sin(h.root.rotation.y) * 0.7;
          const backZ = h.root.position.z - Math.cos(h.root.rotation.y) * 0.7;
          options.onHoofDust(backX, h.root.position.y, backZ, Math.min(2, spd / 1.8));
        }
        if (options.camera && spd > 0.35) {
          const camD = Math.hypot(
            options.camera.position.x - h.root.position.x,
            options.camera.position.z - h.root.position.z
          );
          if (camD < closestMovingDist) {
            closestMovingDist = camD;
            closestMovingSpeed = spd;
          }
        }
        if (spd > 0.12) {
          const targetAngle = Math.atan2(av.x, av.z);
          let diff = targetAngle - h.root.rotation.y;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const maxTurn = 2.6 * dt;
          const turnDelta = Math.max(-maxTurn, Math.min(maxTurn, diff * 4.5 * dt));
          h.root.rotation.y += turnDelta;
          // Natural body bank/lean into turns proportional to speed & turn rate
          const targetLean = Math.max(-0.14, Math.min(0.14, -diff * (spd / 4.0) * 0.22));
          h.model.rotation.z += (targetLean - h.model.rotation.z) * Math.min(1, 6 * dt);
        } else {
          h.model.rotation.z *= Math.max(0, 1 - 6 * dt);
        }
      }
    }
    options.onHoovesUpdate?.(closestMovingDist, closestMovingSpeed);
  }

  return {
    update,
    getRiders: () => riders,
    getPositions: () => horses.map((h) => h.root.position),
    togglePlayerMount,
    getPlayerHorsePose,
  };
}
