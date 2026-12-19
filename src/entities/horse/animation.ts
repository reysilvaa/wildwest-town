import * as THREE from "three";

export const OVERLAY_BONE_NAMES = [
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
}

export function cacheHorseBones(model: THREE.Object3D): HorseBones {
  return {
    spine: model.getObjectByName("spine_02_010") ?? undefined,
    pelvis: model.getObjectByName("pelvis_08") ?? undefined,
    uArmL: model.getObjectByName("upperarm_l_0204") ?? undefined,
    lArmL: model.getObjectByName("lowerarm_l_0205") ?? undefined,
    uArmR: model.getObjectByName("upperarm_r_0270") ?? undefined,
    lArmR: model.getObjectByName("lowerarm_r_0271") ?? undefined,
    uLegL: model.getObjectByName("upperleg_l_0405") ?? undefined,
    lLegL: model.getObjectByName("lowerleg_l_0406") ?? undefined,
    uLegR: model.getObjectByName("upperleg_r_0474") ?? undefined,
    lLegR: model.getObjectByName("lowerleg_r_0475") ?? undefined,
    neck: model.getObjectByName("neck_01_014") ?? undefined,
    tail: model.getObjectByName("tail_01_0367") ?? undefined,
  };
}

export function cacheRiderBones(riderRoot: THREE.Object3D): RiderBones {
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

const _aPos = new THREE.Vector3();
const _cPos = new THREE.Vector3();
const _curDir = new THREE.Vector3();
const _tgtDir = new THREE.Vector3();
const _dQ = new THREE.Quaternion();
const _pQ = new THREE.Quaternion();
const _bQ = new THREE.Quaternion();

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
  m.position.y = h.baseYOffset + (0.5 + 0.5 * Math.sin(p)) * 0.10 * weight;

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

  aimRiderBone(horseRoot, rb.lUpLeg, rb.lLeg, 0.46, -0.58, 0.67);
  aimRiderBone(horseRoot, rb.rUpLeg, rb.rLeg, -0.46, -0.58, 0.67);
  aimRiderBone(horseRoot, rb.lLeg, rb.lFoot, -0.14, -0.97, -0.18);
  aimRiderBone(horseRoot, rb.rLeg, rb.rFoot, 0.14, -0.97, -0.18);

  aimRiderBone(horseRoot, rb.lArm, rb.lForeArm, 0.22, -0.80, 0.56);
  aimRiderBone(horseRoot, rb.lForeArm, rb.lHand, -0.14, handY, handZ);
  aimRiderBone(horseRoot, rb.rArm, rb.rForeArm, -0.22, -0.80, 0.56);
  aimRiderBone(horseRoot, rb.rForeArm, rb.rHand, 0.14, handY, handZ);
}

/**
 * Procedural 2-phase horse mount/dismount animation matching classic leg-swing-over-rump biomechanics:
 * p = 0 (seated in saddle) -> p = 0.55 (lean forward over neck, right leg swings high over rump) -> p = 1 (landed on ground).
 */
export function poseRiderMountDismount(
  horseRoot: THREE.Object3D,
  riderRoot: THREE.Object3D,
  rb: RiderBones,
  p: number
): void {
  const swing = smoothstep(p / 0.55);
  const slide = smoothstep((p - 0.50) / 0.50);
  const leanPeak = Math.sin(smoothstep(p / 0.85) * Math.PI);

  const x = 0.18 * swing + 0.74 * slide;
  const y = 0.42 * (1 - slide) + 0.14 * Math.sin(swing * Math.PI) * (1 - slide);
  const z = 0.04 + 0.08 * swing - 0.02 * slide;
  riderRoot.position.set(x, y, z);
  riderRoot.rotation.set(0, -Math.PI * 0.4 * slide, 0);

  if (rb.spine) {
    rb.spine.rotation.x += 0.92 * leanPeak;
    rb.spine.rotation.z -= 0.18 * leanPeak;
  }

  const legArc = Math.sin(swing * Math.PI);
  const rUpX = -0.46 * (1 - swing) + 0.38 * swing * (1 - slide) + 0.05 * slide;
  const rUpY = -0.58 * (1 - legArc) + 0.42 * legArc - 0.40 * slide;
  const rUpZ = 0.67 * (1 - swing) - 0.92 * legArc * (1 - slide) + 0.08 * slide;
  const rLowX = 0.14 * (1 - swing) + 0.18 * legArc;
  const rLowY = -0.97 * (1 - legArc) + 0.25 * legArc - 0.95 * slide;
  const rLowZ = -0.18 * (1 - legArc) - 0.85 * legArc * (1 - slide);

  const lUpX = 0.46 * (1 - slide) - 0.05 * slide;
  const lUpY = -0.58 * (1 - slide) - 0.98 * slide;
  const lUpZ = 0.67 * (1 - slide) + 0.08 * slide;

  aimRiderBone(horseRoot, rb.lUpLeg, rb.lLeg, lUpX, lUpY, lUpZ);
  aimRiderBone(horseRoot, rb.lLeg, rb.lFoot, -0.08 * (1 - slide), -0.99, -0.12 * (1 - slide));
  aimRiderBone(horseRoot, rb.rUpLeg, rb.rLeg, rUpX, rUpY, rUpZ);
  aimRiderBone(horseRoot, rb.rLeg, rb.rFoot, rLowX, rLowY, rLowZ);

  const grip = 1 - slide;
  aimRiderBone(horseRoot, rb.lArm, rb.lForeArm, 0.18 * grip + 0.12 * slide, -0.75 - 0.20 * slide, 0.62 * grip);
  aimRiderBone(horseRoot, rb.lForeArm, rb.lHand, -0.18 * grip, -0.45 - 0.50 * slide, 0.85 * grip);
  aimRiderBone(horseRoot, rb.rArm, rb.rForeArm, -0.18 * grip - 0.12 * slide, -0.75 - 0.20 * slide, 0.62 * grip);
  aimRiderBone(horseRoot, rb.rForeArm, rb.rHand, 0.18 * grip, -0.45 - 0.50 * slide, 0.85 * grip);
}
