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

export interface HorseAnimState {
  model: THREE.Object3D;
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
  const p = h.phase * 1.15;
  m.position.y = h.baseYOffset + (0.5 + 0.5 * Math.sin(p)) * 0.10 * weight;

  const spine = m.getObjectByName("spine_02_010");
  const pelvis = m.getObjectByName("pelvis_08");
  if (spine) spine.rotation.z += Math.sin(p) * 0.11 * weight;
  if (pelvis) pelvis.rotation.z -= Math.sin(p) * 0.09 * weight;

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
  riderRoot: THREE.Object3D,
  phase: number,
  isWalking: boolean,
  gallop: number
): void {
  const stride = isWalking ? Math.sin(phase) : Math.sin(phase * 0.35) * 0.25;
  const bounce = isWalking ? Math.sin(phase * 2) : Math.sin(phase * 0.5) * 0.2;
  const handY = -0.34 + bounce * (0.045 + gallop * 0.025);
  const handZ = 0.93 + stride * 0.035;

  const spine = riderRoot.getObjectByName("Spine_02");
  if (spine) {
    const baseLean = isWalking ? 0.08 + gallop * 0.20 : 0.03;
    spine.rotation.x += baseLean + bounce * (0.035 + gallop * 0.025);
    spine.rotation.z += stride * 0.03;
  }

  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftUpLeg_063"), riderRoot.getObjectByName("LeftLeg_064"), 0.46, -0.58, 0.67);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightUpLeg_068"), riderRoot.getObjectByName("RightLeg_069"), -0.46, -0.58, 0.67);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftLeg_064"), riderRoot.getObjectByName("LeftFoot_065"), -0.14, -0.97, -0.18);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightLeg_069"), riderRoot.getObjectByName("RightFoot_070"), 0.14, -0.97, -0.18);

  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftArm_013"), riderRoot.getObjectByName("LeftForeArm_014"), 0.22, -0.80, 0.56);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftForeArm_014"), riderRoot.getObjectByName("LeftHand_017"), -0.14, handY, handZ);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightArm_039"), riderRoot.getObjectByName("RightForeArm_040"), -0.22, -0.80, 0.56);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightForeArm_040"), riderRoot.getObjectByName("RightHand_043"), 0.14, handY, handZ);
}

/**
 * Procedural 2-phase horse mount/dismount animation matching classic leg-swing-over-rump biomechanics:
 * p = 0 (seated in saddle) -> p = 0.55 (lean forward over neck, right leg swings high over rump) -> p = 1 (landed on ground).
 */
export function poseRiderMountDismount(
  horseRoot: THREE.Object3D,
  riderRoot: THREE.Object3D,
  p: number
): void {
  // Phase 1 (0..0.55): lean forward & swing right leg up and over the horse's back
  const swing = smoothstep(p / 0.55);
  // Phase 2 (0.50..1.0): slide down the side & straighten torso on landing
  const slide = smoothstep((p - 0.50) / 0.50);
  // Peak lean right as the leg clears the horse's croup
  const leanPeak = Math.sin(smoothstep(p / 0.85) * Math.PI);

  // Position & yaw along the mount/dismount arc (left side of horse = +X in horse local space)
  const x = 0.18 * swing + 0.74 * slide;
  const y = 0.42 * (1 - slide) + 0.14 * Math.sin(swing * Math.PI) * (1 - slide);
  const z = 0.04 + 0.08 * swing - 0.02 * slide;
  riderRoot.position.set(x, y, z);
  riderRoot.rotation.set(0, -Math.PI * 0.4 * slide, 0);

  // Torso pitches forward over the horse's neck while leg swings over
  const spine = riderRoot.getObjectByName("Spine_02");
  if (spine) {
    spine.rotation.x += 0.92 * leanPeak;
    spine.rotation.z -= 0.18 * leanPeak;
  }

  // Right leg: starts hugging right saddle (-0.46, -0.58, 0.67) -> sweeps high back over rump -> lands beside left leg
  const legArc = Math.sin(swing * Math.PI);
  const rUpX = -0.46 * (1 - swing) + 0.38 * swing * (1 - slide) + 0.05 * slide;
  const rUpY = -0.58 * (1 - legArc) + 0.42 * legArc - 0.40 * slide;
  const rUpZ = 0.67 * (1 - swing) - 0.92 * legArc * (1 - slide) + 0.08 * slide;
  const rLowX = 0.14 * (1 - swing) + 0.18 * legArc;
  const rLowY = -0.97 * (1 - legArc) + 0.25 * legArc - 0.95 * slide;
  const rLowZ = -0.18 * (1 - legArc) - 0.85 * legArc * (1 - slide);

  // Left leg: stays braced in stirrup during swing, then straightens onto ground
  const lUpX = 0.46 * (1 - slide) - 0.05 * slide;
  const lUpY = -0.58 * (1 - slide) - 0.98 * slide;
  const lUpZ = 0.67 * (1 - slide) + 0.08 * slide;

  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftUpLeg_063"), riderRoot.getObjectByName("LeftLeg_064"), lUpX, lUpY, lUpZ);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftLeg_064"), riderRoot.getObjectByName("LeftFoot_065"), -0.08 * (1 - slide), -0.99, -0.12 * (1 - slide));
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightUpLeg_068"), riderRoot.getObjectByName("RightLeg_069"), rUpX, rUpY, rUpZ);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightLeg_069"), riderRoot.getObjectByName("RightFoot_070"), rLowX, rLowY, rLowZ);

  // Hands: brace on saddle pommel & mane during swing, then relax to sides on landing
  const grip = 1 - slide;
  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftArm_013"), riderRoot.getObjectByName("LeftForeArm_014"), 0.18 * grip + 0.12 * slide, -0.75 - 0.20 * slide, 0.62 * grip);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("LeftForeArm_014"), riderRoot.getObjectByName("LeftHand_017"), -0.18 * grip, -0.45 - 0.50 * slide, 0.85 * grip);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightArm_039"), riderRoot.getObjectByName("RightForeArm_040"), -0.18 * grip - 0.12 * slide, -0.75 - 0.20 * slide, 0.62 * grip);
  aimRiderBone(horseRoot, riderRoot.getObjectByName("RightForeArm_040"), riderRoot.getObjectByName("RightHand_043"), 0.18 * grip, -0.45 - 0.50 * slide, 0.85 * grip);
}
