import type * as THREE from "three";

export interface HorseCollider {
  position: THREE.Vector3;
  rotationY: number;
}

export const HORSE_OBB_HALF_W = 0.52;
export const HORSE_OBB_HALF_L = 0.92;
