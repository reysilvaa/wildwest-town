import * as THREE from "three";
import { CollisionWorld } from "@/core/physics/collision.js";
import { CrowdWorld } from "@/core/physics/crowd.js";
import { initRagdollPhysics } from "@/core/physics/ragdoll.js";

/**
 * Initializes town surface meshes, incremental BVH trees (8/frame),
 * Recast NavMesh CrowdWorld, and Rapier ragdoll physics.
 */
export function bootstrapTownPhysics(townRoot: THREE.Object3D): void {
  CollisionWorld.getInstance().setSurfaceMeshes([townRoot]);

  const bvhQueue: THREE.BufferGeometry[] = [];
  const seenGeos = new Set<THREE.BufferGeometry>();
  townRoot.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const geo = (child as THREE.Mesh).geometry;
      if (geo && !seenGeos.has(geo)) {
        seenGeos.add(geo);
        bvhQueue.push(geo);
      }
    }
  });

  const buildBvhSlice = () => {
    for (let k = 0; k < 8 && bvhQueue.length > 0; k++) {
      bvhQueue.pop()?.computeBoundsTree?.();
    }
    if (bvhQueue.length > 0) requestAnimationFrame(buildBvhSlice);
  };
  requestAnimationFrame(buildBvhSlice);

  setTimeout(() => {
    void CrowdWorld.getInstance().initFromScene(townRoot);
    void initRagdollPhysics();
  }, 60);
}
