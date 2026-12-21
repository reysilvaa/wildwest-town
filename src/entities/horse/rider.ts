import * as THREE from "three";
import { getModelsManifest } from "@/core/assets/loader.js";
import { getGroundHeightOnly } from "@/core/math/terrain-height.js";
import { assembleModularCharacter, getRandomHatUrl } from "@/entities/npc/modular.js";
import { createNPCRagdoll, type NPCRagdoll } from "@/core/physics/ragdoll.js";
import { ENTITY_DIMENSIONS, NPC_BONES } from "@/core/constants/rig.js";

const _saddlePos = new THREE.Vector3();
const _hipsPos = new THREE.Vector3();

export interface AttachedRider {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  animations: Map<string, THREE.AnimationClip>;
  rideAction?: THREE.AnimationAction;
  idleAction?: THREE.AnimationAction;
  portraitUrl: string;
}

export async function attachHorseRider(
  horseRoot: THREE.Group,
  charIndex: number,
  rideClip: THREE.AnimationClip | null,
  idleClip: THREE.AnimationClip | null
): Promise<AttachedRider | undefined> {
  const manifest = await getModelsManifest();
  const charUrl = manifest.npc.characters[charIndex % manifest.npc.characters.length];
  if (!charUrl) return undefined;

  const npcModel = await assembleModularCharacter({
    modelUrl: charUrl,
    accessoryUrl: await getRandomHatUrl(),
  });

  npcModel.root.scale.setScalar(ENTITY_DIMENSIONS.riderScale);
  npcModel.root.position.set(0, 0.42, 0.04);
  npcModel.root.rotation.set(0, 0, 0);
  horseRoot.add(npcModel.root);

  const rideAction = rideClip ? npcModel.mixer.clipAction(rideClip) : undefined;
  const idleAction = idleClip ? npcModel.mixer.clipAction(idleClip) : undefined;
  rideAction?.play();
  const portraitUrl = charUrl.includes("/characters/")
    ? charUrl.replace("/characters/", "/portraits/").replace(/\.glb(\?.*)?$/i, ".png")
    : "/models/npc/portraits/npc_001.png";
  return {
    root: npcModel.root,
    mixer: npcModel.mixer,
    animations: npcModel.animations,
    rideAction,
    idleAction,
    portraitUrl,
  };
}

export function syncRiderToSaddle(
  horseRoot: THREE.Group,
  saddleBone: THREE.Object3D,
  riderRoot: THREE.Group,
  phase: number,
  isMoving: boolean,
  gallop: number
): void {
  saddleBone.getWorldPosition(_saddlePos);
  horseRoot.worldToLocal(_saddlePos);
  const bob = isMoving ? Math.sin(phase * 2) * (0.015 + gallop * 0.012) : Math.sin(phase * 0.5) * 0.005;
  const hips = riderRoot.getObjectByName(NPC_BONES.hips);
  if (hips) {
    // Normalize by aligning the actual Hips_01 bone to the saddle seat so every NPC model sits identically.
    hips.getWorldPosition(_hipsPos);
    horseRoot.worldToLocal(_hipsPos);
    riderRoot.position.x += _saddlePos.x - _hipsPos.x;
    riderRoot.position.y += _saddlePos.y + ENTITY_DIMENSIONS.riderSaddleOffsetY + bob - _hipsPos.y;
    riderRoot.position.z += _saddlePos.z + ENTITY_DIMENSIONS.riderSaddleOffsetZ - _hipsPos.z;
  } else {
    riderRoot.position.set(_saddlePos.x, _saddlePos.y - 0.50 + bob, _saddlePos.z + 0.05);
  }
}

export function ejectRiderRagdoll(
  scene: THREE.Scene,
  horseRoot: THREE.Group,
  riderRoot: THREE.Group,
  riderMixer: THREE.AnimationMixer | undefined,
  impulseDir: THREE.Vector3 | undefined,
  onReady: (ragdoll: NPCRagdoll | null) => void
): void {
  const wp = riderRoot.getWorldPosition(new THREE.Vector3());
  const wq = riderRoot.getWorldQuaternion(new THREE.Quaternion());
  const sideX = Math.cos(horseRoot.rotation.y) * 1.15;
  const sideZ = -Math.sin(horseRoot.rotation.y) * 1.15;
  const outDir = impulseDir
    ? impulseDir.clone().add(new THREE.Vector3(sideX, 0.25, sideZ)).normalize()
    : new THREE.Vector3(sideX, 0.25, sideZ).normalize();
  scene.add(riderRoot);
  riderRoot.position.set(wp.x + sideX, getGroundHeightOnly(wp.x + sideX, wp.z + sideZ), wp.z + sideZ);
  riderRoot.quaternion.copy(wq);
  riderMixer?.stopAllAction();
  void createNPCRagdoll(riderRoot, outDir).then(onReady);
}
