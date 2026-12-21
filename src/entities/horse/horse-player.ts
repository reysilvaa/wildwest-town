import type * as THREE from "three";
import { getGroundHeightOnly } from "@/core/math/terrain-height.js";
import { getMoveInput } from "@/systems/control/keyboard.js";
import { type BaseMovement } from "@/systems/gameplay/locomotion.js";
import { syncRiderToSaddle } from "@/entities/horse/rider.js";
import { updateReinStrip, type ReinStrip } from "@/entities/horse/reins.js";
import {
  applyHorseTurnLook,
  poseRider,
  updateHorseOverlay,
  type HorseAnimState,
  type RiderBones,
} from "@/entities/horse/animation.js";
import type { NPCController } from "@/entities/npc/controller.js";
import type { NPCRagdoll } from "@/core/physics/ragdoll.js";
import { WORLD_GRAVITY } from "@/core/constants/game.js";
import { getLowestBoneY } from "@/core/assets/model-utils.js";
import { smoothstep } from "@/core/math/math.js";

export interface PlayableHorseState extends HorseAnimState {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  saddleBone?: THREE.Object3D;
  riderRoot?: THREE.Group;
  riderBones?: RiderBones;
  riderMixer?: THREE.AnimationMixer;
  riderRagdoll?: NPCRagdoll | null;
  reins?: ReinStrip[];
  idleAction: THREE.AnimationAction | null;
  walkAction: THREE.AnimationAction | null;
  runAction: THREE.AnimationAction | null;
  deathVelY?: number;
  curSpeed: number;
  turnBlend: number;
}

/**
 * Updates a dead horse: advances Death clip, applies WORLD_GRAVITY to lowest animated bone, and updates rider ragdoll.
 */
export function updateDeadHorse(h: PlayableHorseState, dt: number): void {
  h.mixer.timeScale = 1.65;
  h.mixer.update(dt);
  h.model.updateMatrixWorld(true);
  let minBoneY = getLowestBoneY(h.model);
  if (!Number.isFinite(minBoneY)) minBoneY = h.root.position.y;
  const targetFloor = h.root.position.y + 0.14;
  if (minBoneY > targetFloor + 0.01) {
    h.deathVelY = (h.deathVelY ?? 0) + WORLD_GRAVITY * dt;
    const drop = h.deathVelY * dt;
    const clamped = Math.max(targetFloor - minBoneY, drop);
    h.model.position.y += clamped;
    if (minBoneY + clamped <= targetFloor + 0.005) h.deathVelY = 0;
  } else {
    h.model.position.y += targetFloor - minBoneY;
    h.deathVelY = 0;
  }
  if (h.riderRagdoll) h.riderRagdoll.update(dt);
}

/**
 * Updates the player-mounted horse locomotion, animations, rider sync, and reins.
 * Returns { mover, movingSpeed } so the caller tracks active movement strategy & hoof audio.
 */
export function updatePlayerHorse(
  h: PlayableHorseState,
  dt: number,
  activeMover: BaseMovement,
  horseTrot: BaseMovement,
  horseGallop: BaseMovement,
  npcs?: readonly NPCController[],
  onHoofDust?: (x: number, y: number, z: number, intensity: number) => void
): { mover: BaseMovement; moved: boolean; absSpeed: number } {
  const { fwd, turn, sprint } = getMoveInput();
  let mover = activeMover;
  const nextMover = sprint ? horseGallop : horseTrot;
  if (nextMover !== mover) {
    nextMover.syncSpeed(mover.getSpeed());
    mover = nextMover;
  }

  const hitNpc = (x: number, z: number) =>
    Boolean(npcs?.some((n) => n.model?.root.visible && Math.hypot(x - n.getPosition().x, z - n.getPosition().z) < 1.0));
  const res = mover.step(h.root.position, h.root.rotation.y, fwd, turn, dt, hitNpc);
  h.root.rotation.y = res.rotY;
  h.curSpeed = res.speed;
  const absSpd = Math.abs(h.curSpeed);
  const targetLean = Math.max(-0.16, Math.min(0.16, turn * (absSpd / 6.0) * 0.16));
  h.model.rotation.z += (targetLean - h.model.rotation.z) * Math.min(1, 6 * dt);
  h.turnBlend += (turn - h.turnBlend) * Math.min(1, 7 * dt);

  const isTurningInPlace = !res.moved && turn !== 0;
  if (res.moved || isTurningInPlace) {
    if (res.moved) h.root.position.set(res.x, getGroundHeightOnly(res.x, res.z), res.z);
    if (h.walkAction && !h.walkAction.isRunning()) {
      h.idleAction?.fadeOut(0.2);
      h.walkAction.reset().fadeIn(0.2).play();
    }
    if (res.moved && absSpd > 1.2 && onHoofDust) {
      const backX = h.root.position.x - Math.sin(h.root.rotation.y) * 0.7;
      const backZ = h.root.position.z - Math.cos(h.root.rotation.y) * 0.7;
      onHoofDust(backX, h.root.position.y, backZ, Math.min(2.2, absSpd / 2.2));
    }
  } else if (h.idleAction && !h.idleAction.isRunning()) {
    h.walkAction?.fadeOut(0.25);
    h.idleAction.reset().fadeIn(0.25).play();
  }

  const isMoving = absSpd > 0.25;
  const gallop = isMoving ? smoothstep((absSpd - 2.4) / 2.8) : 0;
  const wantRun = isMoving && gallop > 0.35 && Boolean(h.runAction);
  if (wantRun && h.runAction && !h.runAction.isRunning()) {
    h.walkAction?.fadeOut(0.2);
    h.runAction.reset().fadeIn(0.2).play();
  } else if (!wantRun && (res.moved || isTurningInPlace) && h.runAction?.isRunning()) {
    h.runAction.fadeOut(0.2);
    h.walkAction?.reset().fadeIn(0.2).play();
  }
  h.phase += dt * (isMoving ? 5.2 + gallop * 2.8 : 1.8);
  h.mixer.timeScale = isMoving ? Math.max(0.65, Math.min(1.6, absSpd / (wantRun ? 4.2 : 1.8))) : isTurningInPlace ? 0.85 : 1.0;
  h.mixer.update(dt);
  applyHorseTurnLook(h, h.turnBlend);
  if (!isMoving && !isTurningInPlace) updateHorseOverlay(h, dt);
  if (h.riderRoot && h.saddleBone) {
    syncRiderToSaddle(h.root, h.saddleBone, h.riderRoot, h.phase, isMoving, gallop);
  }
  if (h.riderMixer) {
    h.riderMixer.timeScale = isMoving ? 1.15 + gallop * 0.65 : 0.45;
    h.riderMixer.update(dt);
  }
  if (h.riderRoot && h.riderBones) {
    poseRider(h.root, h.riderBones, h.phase, isMoving, gallop);
  }
  if (h.reins) {
    for (let r = 0; r < h.reins.length; r++) {
      const rein = h.reins[r]!;
      rein.mesh.visible = true;
      updateReinStrip(h.root, rein);
    }
  }
  return { mover, moved: res.moved, absSpeed: absSpd };
}
