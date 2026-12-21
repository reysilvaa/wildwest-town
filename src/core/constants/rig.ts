/**
 * Single Source of Truth for canonical skeleton bone names & entity scale/offset dimensions.
 * - NPC rig: 60-bone SK_NPC_Base
 * - Horse rig: 33-bone Midnight western horse
 */

export const NPC_BONES = {
  hips: "Hips_01",
  spine: "Spine_02",
  head: "Head_08",
  leftArm: "LeftArm_013",
  leftForeArm: "LeftForeArm_014",
  leftHand: "LeftHand_017",
  leftHandMiddle1: "LeftHandMiddle1_026",
  rightArm: "RightArm_039",
  rightForeArm: "RightForeArm_040",
  rightHand: "RightHand_043",
  rightHandMiddle1: "RightHandMiddle1_052",
  socketWeapon: "Socket_RightHand_Weapon",
  socketLantern: "Socket_LeftHand_Lantern",
  socketHat: "Socket_Head_Hat",
  socketHolster: "Socket_Hips_Holster",
} as const;

export const HORSE_BONES = {
  rootJoint: "GLTF_created_0_rootJoint",
  hipsRoot: "Horse_31",
  pelvis: "Pelvis_30",
  spine: "Spine_18",
  chest: "Chest_14",
  neck: "Neck_5",
  poll: "Poll_4",
  head: "Head_3",
  saddle: "Saddle_17",
  tail1: "Tail1_21",
} as const;

export const HORSE_OVERLAY_BONES = [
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

export const ENTITY_DIMENSIONS = {
  horseTargetHeight: 1.62,
  riderScale: 0.83,
  riderSaddleOffsetY: 0.06,
  riderSaddleOffsetZ: -0.12,
} as const;
