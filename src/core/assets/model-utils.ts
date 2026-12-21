import * as THREE from "three";

const _tmpVec = new THREE.Vector3();

/**
 * Computes uniform scale and grounding offsets to normalize a loaded GLTF root to a target height.
 */
export function normalizeModelScale(
  root: THREE.Object3D,
  targetHeight: number,
  centerXZ = false
): { scale: number; xOffset: number; yOffset: number; zOffset: number } {
  const box = new THREE.Box3().setFromObject(root);
  const center = box.getCenter(_tmpVec);
  const rawHeight = box.max.y - box.min.y;
  const scale = rawHeight > 0.001 ? targetHeight / rawHeight : 1;
  return {
    scale,
    xOffset: centerXZ ? -center.x * scale : 0,
    yOffset: -box.min.y * scale,
    zOffset: centerXZ ? -center.z * scale : 0,
  };
}

/**
 * Returns the lowest animated bone world Y (excluding static root anchor bones).
 */
export function getLowestBoneY(
  root: THREE.Object3D,
  exclude = /rootJoint|Horse_31/i
): number {
  let minY = Infinity;
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone && !exclude.test(o.name)) {
      const by = o.getWorldPosition(_tmpVec).y;
      if (by < minY) minY = by;
    }
  });
  return minY;
}

/**
 * Sets shadow flags (and optional frustum culling) on all meshes under root.
 */
export function applyShadows(
  root: THREE.Object3D,
  castShadow = true,
  receiveShadow = true,
  frustumCulled?: boolean
): void {
  root.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = castShadow;
      c.receiveShadow = receiveShadow;
      if (frustumCulled !== undefined) c.frustumCulled = frustumCulled;
    }
  });
}
