import * as THREE from "three";
import { aimBoneLocal } from "@/core/rig.js";

export const OVERLAY_BONE_NAMES = [
  "Neck_5",
  "Poll_4",
  "Head_3",
  "Ear_L_0",
  "Ear_R_1",
  "spine_5",
  "spine_6",
  "head",
  "ear_1_l",
  "ear_1_r",
] as const;

export interface HorseBones {
  spine?: THREE.Object3D;
  pelvis?: THREE.Object3D;
  uArmL?: THREE.Object3D;
  lArmL?: THREE.Object3D;
  uArmR?: THREE.Object3D;
  lArmR?: THREE.Object3D;
  uLegL?: THREE.Object3D;
  lLegL?: THREE.Object3D;
  uLegR?: THREE.Object3D;
  lLegR?: THREE.Object3D;
  neck?: THREE.Object3D;
  head?: THREE.Object3D;
  tail?: THREE.Object3D;
}

export interface RiderBones {
  spine?: THREE.Object3D;
  lUpLeg?: THREE.Object3D;
  lLeg?: THREE.Object3D;
  lFoot?: THREE.Object3D;
  rUpLeg?: THREE.Object3D;
  rLeg?: THREE.Object3D;
  rFoot?: THREE.Object3D;
  lArm?: THREE.Object3D;
  lForeArm?: THREE.Object3D;
  lHand?: THREE.Object3D;
  rArm?: THREE.Object3D;
  rForeArm?: THREE.Object3D;
  rHand?: THREE.Object3D;
  lFingers: THREE.Object3D[];
  rFingers: THREE.Object3D[];
  lThumb: THREE.Object3D[];
  rThumb: THREE.Object3D[];
}

export function cacheHorseBones(model: THREE.Object3D): HorseBones {
  return {
    spine: model.getObjectByName("Spine_18") ?? model.getObjectByName("spine_2") ?? model.getObjectByName("spine_02_010") ?? undefined,
    pelvis: model.getObjectByName("Pelvis_30") ?? model.getObjectByName("hips") ?? model.getObjectByName("pelvis_08") ?? undefined,
    uArmL: model.getObjectByName("Shoulder_L_9") ?? model.getObjectByName("front_humerus_l") ?? model.getObjectByName("upperarm_l_0204") ?? undefined,
    lArmL: model.getObjectByName("Forearm_L_8") ?? model.getObjectByName("front_leg_upper_l") ?? model.getObjectByName("lowerarm_l_0205") ?? undefined,
    uArmR: model.getObjectByName("Shoulder_R_13") ?? model.getObjectByName("front_humerus_r") ?? model.getObjectByName("upperarm_r_0270") ?? undefined,
    lArmR: model.getObjectByName("Forearm_R_12") ?? model.getObjectByName("front_leg_upper_r") ?? model.getObjectByName("lowerarm_r_0271") ?? undefined,
    uLegL: model.getObjectByName("Thigh_L_25") ?? model.getObjectByName("back_leg_upper_l") ?? model.getObjectByName("upperleg_l_0405") ?? undefined,
    lLegL: model.getObjectByName("Stifle_L_24") ?? model.getObjectByName("back_leg_lower_l") ?? model.getObjectByName("lowerleg_l_0406") ?? undefined,
    uLegR: model.getObjectByName("Thigh_R_29") ?? model.getObjectByName("back_leg_upper_r") ?? model.getObjectByName("upperleg_r_0474") ?? undefined,
    lLegR: model.getObjectByName("Stifle_R_28") ?? model.getObjectByName("back_leg_lower_r") ?? model.getObjectByName("lowerleg_r_0475") ?? undefined,
    neck: model.getObjectByName("Neck_5") ?? model.getObjectByName("spine_5") ?? model.getObjectByName("neck_01_014") ?? undefined,
    head: model.getObjectByName("Head_3") ?? model.getObjectByName("head") ?? model.getObjectByName("head_019") ?? undefined,
    tail: model.getObjectByName("Tail1_21") ?? model.getObjectByName("tail_1") ?? model.getObjectByName("tail_01_0367") ?? undefined,
  };
}

export function cacheRiderBones(riderRoot: THREE.Object3D): RiderBones {
  const lFingers: THREE.Object3D[] = [];
  const rFingers: THREE.Object3D[] = [];
  const lThumb: THREE.Object3D[] = [];
  const rThumb: THREE.Object3D[] = [];
  riderRoot.traverse((o) => {
    const n = o.name;
    if (/^LeftHand(Index|Middle|Ring|Pinky)[123]_/i.test(n)) lFingers.push(o);
    else if (/^RightHand(Index|Middle|Ring|Pinky)[123]_/i.test(n)) rFingers.push(o);
    else if (/^LeftHandThumb[123]_/i.test(n)) lThumb.push(o);
    else if (/^RightHandThumb[123]_/i.test(n)) rThumb.push(o);
  });
  return {
    spine: riderRoot.getObjectByName("Spine_02") ?? undefined,
    lUpLeg: riderRoot.getObjectByName("LeftUpLeg_063") ?? undefined,
    lLeg: riderRoot.getObjectByName("LeftLeg_064") ?? undefined,
    lFoot: riderRoot.getObjectByName("LeftFoot_065") ?? undefined,
    rUpLeg: riderRoot.getObjectByName("RightUpLeg_068") ?? undefined,
    rLeg: riderRoot.getObjectByName("RightLeg_069") ?? undefined,
    rFoot: riderRoot.getObjectByName("RightFoot_070") ?? undefined,
    lArm: riderRoot.getObjectByName("LeftArm_013") ?? undefined,
    lForeArm: riderRoot.getObjectByName("LeftForeArm_014") ?? undefined,
    lHand: riderRoot.getObjectByName("LeftHand_017") ?? undefined,
    rArm: riderRoot.getObjectByName("RightArm_039") ?? undefined,
    rForeArm: riderRoot.getObjectByName("RightForeArm_040") ?? undefined,
    rHand: riderRoot.getObjectByName("RightHand_043") ?? undefined,
    lFingers,
    rFingers,
    lThumb,
    rThumb,
  };
}

export interface HorseAnimState {
  model: THREE.Object3D;
  bones: HorseBones;
  baseYOffset: number;
  phase: number;
  overlayMixer: THREE.AnimationMixer;
  overlayBones: THREE.Object3D[];
  overlayBaseQuats: THREE.Quaternion[];
  overlayActions: THREE.AnimationAction[];
  activeOverlay: THREE.AnimationAction | null;
  overlayCooldown: number;
}

export function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function applyHorseGallop(h: HorseAnimState, weight: number): void {
  const m = h.model;
  if (weight <= 0.005) {
    m.position.y = h.baseYOffset;
    return;
  }
  const b = h.bones;
  const p = h.phase * 1.15;
  m.position.y = h.baseYOffset + Math.sin(p) * 0.035 * weight;

  if (b.spine) b.spine.rotation.z += Math.sin(p) * 0.11 * weight;
  if (b.pelvis) b.pelvis.rotation.z -= Math.sin(p) * 0.09 * weight;

  const fL = Math.sin(p);
  const fR = Math.sin(p - 0.5);
  const fKneeL = 0.5 - 0.5 * fL;
  const fKneeR = 0.5 - 0.5 * fR;
  if (b.uArmL) b.uArmL.rotation.z += fL * 0.48 * weight;
  if (b.lArmL) b.lArmL.rotation.z += fKneeL * fKneeL * 0.72 * weight;
  if (b.uArmR) b.uArmR.rotation.z += fR * 0.48 * weight;
  if (b.lArmR) b.lArmR.rotation.z += fKneeR * fKneeR * 0.72 * weight;

  const hL = Math.sin(p + Math.PI);
  const hR = Math.sin(p + Math.PI - 0.5);
  const hTuckL = 0.5 + 0.5 * hL;
  const hTuckR = 0.5 + 0.5 * hR;
  if (b.uLegL) b.uLegL.rotation.z += hL * 0.52 * weight;
  if (b.lLegL) b.lLegL.rotation.z -= hTuckL * hTuckL * 0.55 * weight;
  if (b.uLegR) b.uLegR.rotation.z += hR * 0.52 * weight;
  if (b.lLegR) b.lLegR.rotation.z -= hTuckR * hTuckR * 0.55 * weight;

  if (b.neck) b.neck.rotation.z -= (0.10 + Math.sin(p) * 0.08) * weight;
  if (b.tail) b.tail.rotation.z += (0.30 + Math.sin(p * 2) * 0.06) * weight;
}

export function applyHorseTurnLook(h: HorseAnimState, turnAmount: number): void {
  if (Math.abs(turnAmount) < 0.005) return;
  const b = h.bones;
  if (b.neck) b.neck.rotation.y += turnAmount * 0.30;
  if (b.head) b.head.rotation.y += turnAmount * 0.24;
}

export function updateHorseOverlay(h: HorseAnimState, dt: number): void {
  if (h.overlayActions.length === 0) return;

  if (h.activeOverlay) {
    for (let i = 0; i < h.overlayBones.length; i++) {
      h.overlayBaseQuats[i]!.copy(h.overlayBones[i]!.quaternion);
    }

    h.overlayMixer.update(dt);

    const dur = h.activeOverlay.getClip().duration;
    const t = h.activeOverlay.time;
    const fade = Math.min(0.75, dur * 0.28);
    const w = smoothstep(t / fade) * smoothstep((dur - t) / fade);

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

export function poseRider(
  horseRoot: THREE.Object3D,
  rb: RiderBones,
  phase: number,
  isWalking: boolean,
  gallop: number
): void {
  const stride = isWalking ? Math.sin(phase) : Math.sin(phase * 0.35) * 0.25;
  const bounce = isWalking ? Math.sin(phase * 2) : Math.sin(phase * 0.5) * 0.2;
  const handY = -0.34 + bounce * (0.045 + gallop * 0.025);
  const handZ = 0.93 + stride * 0.035;

  if (rb.spine) {
    const baseLean = isWalking ? 0.08 + gallop * 0.20 : 0.03;
    rb.spine.rotation.x += baseLean + bounce * (0.035 + gallop * 0.025);
    rb.spine.rotation.z += stride * 0.03;
  }

  aimBoneLocal(horseRoot, rb.lUpLeg, rb.lLeg, 0.46, -0.58, 0.67);
  aimBoneLocal(horseRoot, rb.rUpLeg, rb.rLeg, -0.46, -0.58, 0.67);
  aimBoneLocal(horseRoot, rb.lLeg, rb.lFoot, -0.14, -0.97, -0.18);
  aimBoneLocal(horseRoot, rb.rLeg, rb.rFoot, 0.14, -0.97, -0.18);

  aimBoneLocal(horseRoot, rb.lArm, rb.lForeArm, 0.22, -0.80, 0.56);
  aimBoneLocal(horseRoot, rb.lForeArm, rb.lHand, -0.14, handY, handZ);
  aimBoneLocal(horseRoot, rb.rArm, rb.rForeArm, -0.22, -0.80, 0.56);
  aimBoneLocal(horseRoot, rb.rForeArm, rb.rHand, 0.14, handY, handZ);

  // Curl fingers into a natural rein-gripping fist
  for (let i = 0; i < rb.lFingers.length; i++) rb.lFingers[i]!.rotation.z = 1.05;
  for (let i = 0; i < rb.rFingers.length; i++) rb.rFingers[i]!.rotation.z = -1.05;
  for (let i = 0; i < rb.lThumb.length; i++) {
    rb.lThumb[i]!.rotation.x = 0.45;
    rb.lThumb[i]!.rotation.z = 0.55;
  }
  for (let i = 0; i < rb.rThumb.length; i++) {
    rb.rThumb[i]!.rotation.x = 0.45;
    rb.rThumb[i]!.rotation.z = -0.55;
  }
}

/**
 * Clean horse mount/dismount transition: slides rider smoothly between saddle and ground
 * while blending out the seated leg/arm pose into the natural standing Idle clip.
 */
export function poseRiderMountDismount(
  _horseRoot: THREE.Object3D,
  riderRoot: THREE.Object3D,
  rb: RiderBones,
  p: number
): void {
  const slide = smoothstep(p);
  const hop = Math.sin(slide * Math.PI) * 0.14;

  // Slide smoothly from saddle (0, 0.42, 0.04) to standing cleanly beside horse (0.95, 0, 0.04)
  riderRoot.position.set(0.95 * slide, 0.42 * (1 - slide) + hop, 0.04);
  riderRoot.rotation.set(0, 0, 0);

  // Only keep subtle seated leg blend in the first half; let Idle animation take over cleanly on landing
  if (slide < 0.55) {
    const w = 1 - slide / 0.55;
    if (rb.spine) rb.spine.rotation.x += 0.12 * w;
    aimBoneLocal(riderRoot, rb.lUpLeg, rb.lLeg, 0.42 * w, -0.58 * w - (1 - w), 0.55 * w);
    aimBoneLocal(riderRoot, rb.rUpLeg, rb.rLeg, -0.42 * w, -0.58 * w - (1 - w), 0.55 * w);
  }
}
