import type * as THREE from "three";

export interface HorseCollider {
  position: THREE.Vector3;
  rotationY: number;
}

export const HORSE_OBB_HALF_W = 0.52;
export const HORSE_OBB_HALF_L = 0.92;

/** Returns true if point (px, pz) overlaps a horse's oriented bounding box (plus optional padding). */
export function isPointInsideHorseOBB(
  px: number,
  pz: number,
  horse: HorseCollider,
  pad = 0
): boolean {
  const dx = px - horse.position.x;
  const dz = pz - horse.position.z;
  const c = Math.cos(horse.rotationY);
  const s = Math.sin(horse.rotationY);
  const localX = dx * c - dz * s;
  const localZ = dx * s + dz * c;
  return Math.abs(localX) < HORSE_OBB_HALF_W + pad && Math.abs(localZ) < HORSE_OBB_HALF_L + pad;
}
