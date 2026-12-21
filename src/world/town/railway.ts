import * as THREE from "three";
import { getModelsManifest, loadOptionalGLTF } from "@/core/assets/loader.js";
import { getRoutesConfig } from "@/core/assets/routes.js";
import { applyShadows } from "@/core/assets/model-utils.js";
import { getGroundHeightOnly } from "@/core/math/terrain-height.js";
import { CollisionWorld } from "@/core/physics/collision.js";
import { QUALITY } from "@/core/engine/quality.js";

export const RAILWAY_TRACK_X = -64.0;
const TRACK_SEGMENT_LEN = 17.7;
const TRACK_START_Z = -106.0;
const TRACK_COUNT = 13; // Covers Z = -106 .. +124

/**
 * Places static Desert Railway Outpost infrastructure (tracks, station, water tower, cargo, shed)
 * and registers their static collision boxes in CollisionWorld.
 */
export function initRailwayOutpost(scene: THREE.Scene): void {
  const staticRoot = new THREE.Group();
  staticRoot.name = "desert-railway-outpost";
  scene.add(staticRoot);

  void (async () => {
    try {
      const [manifest, routes] = await Promise.all([getModelsManifest(), getRoutesConfig()]);
      const rw = routes?.railway;
      const trackX = rw?.trackX ?? RAILWAY_TRACK_X;
      const segLen = rw?.trackSegmentLen ?? TRACK_SEGMENT_LEN;
      const startZ = rw?.trackStartZ ?? TRACK_START_Z;
      const count = rw?.trackCount ?? TRACK_COUNT;
      const [trackGltf, stationGltf, towerGltf, cargoGltf, shedGltf] = await Promise.all([
        loadOptionalGLTF(manifest.kit?.["railway_track_001"]),
        loadOptionalGLTF(manifest.buildings?.["train_station_001"]),
        loadOptionalGLTF(manifest.structures?.["railway_water_tower"]),
        loadOptionalGLTF(manifest.kit?.["railway_cargo_001"]),
        loadOptionalGLTF(manifest.kit?.["railway_shed_001"]),
      ]);

      const prepShadows = (obj: THREE.Object3D, cast = true) =>
        applyShadows(obj, cast && QUALITY.tier !== "low", true);

      if (trackGltf) {
        for (let i = 0; i < count; i++) {
          const seg = trackGltf.scene.clone(true);
          const z = startZ + i * segLen;
          seg.position.set(trackX, getGroundHeightOnly(trackX, z), z);
          prepShadows(seg, false);
          staticRoot.add(seg);
        }
      }

      const collision = CollisionWorld.getInstance();
      const placeStatic = (
        gltf: Awaited<ReturnType<typeof loadOptionalGLTF>>,
        x: number,
        z: number,
        rotY = 0,
        addCollider = true
      ) => {
        if (!gltf) return;
        const obj = gltf.scene.clone(true);
        obj.position.set(x, getGroundHeightOnly(x, z), z);
        obj.rotation.y = rotY;
        prepShadows(obj, true);
        staticRoot.add(obj);
        if (addCollider) {
          obj.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(obj);
          box.expandByVector(new THREE.Vector3(-0.35, 0, -0.35));
          collision.addBox(box);
        }
      };

      placeStatic(stationGltf, RAILWAY_TRACK_X + 10.2, -4.0, 0, true);
      placeStatic(cargoGltf, RAILWAY_TRACK_X + 10.6, 0.8, 0, false);
      placeStatic(towerGltf, RAILWAY_TRACK_X + 7.2, -19.5, 0, true);
      placeStatic(shedGltf, RAILWAY_TRACK_X + 10.2, 12.5, 0, true);
    } catch (err) {
      console.warn("[RailwayOutpost] Failed to load static railway infrastructure:", err);
    }
  })();
}
