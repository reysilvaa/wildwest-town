import * as THREE from "three";
import { NPC, type NPCOptions, type NPCController, type NPCZone } from "@/entities/npc/controller.js";
import { CollisionWorld } from "@/core/physics/collision.js";
import type { InteractiveBuilding } from "@/world/town/town.js";
import { QUALITY } from "@/core/engine/quality.js";

export * from "@/entities/npc/controller.js";
export * from "@/entities/npc/modular.js";

const registeredNPCs: NPCController[] = [];

// Interleaved across all 4 districts so every quality tier spreads evenly around town
const NPC_SPAWNS: ReadonlyArray<{ pos: [number, number, number]; zone: NPCZone }> = [
  { pos: [13.2, 0.45, -7.5], zone: "center" }, { pos: [5.2, 0.0, 26.5], zone: "south" },
  { pos: [-21.5, 0.0, -10.0], zone: "west" }, { pos: [33.0, 0.0, -12.0], zone: "east" },
  { pos: [6.8, 0.45, 7.0], zone: "center" }, { pos: [15.0, 0.0, 31.0], zone: "south" },
  { pos: [-23.0, 0.0, 4.0], zone: "west" }, { pos: [38.0, 0.0, 3.0], zone: "east" },
  { pos: [13.0, 0.45, -16.0], zone: "center" }, { pos: [4.8, 0.0, 39.5], zone: "south" },
  { pos: [-22.0, 0.0, 15.0], zone: "west" }, { pos: [33.5, 0.0, 18.0], zone: "east" },
  { pos: [8.8, 0.45, 17.5], zone: "center" }, { pos: [14.8, 0.0, 44.0], zone: "south" },
  { pos: [-22.5, 0.0, 28.0], zone: "west" }, { pos: [34.0, 0.0, 32.0], zone: "east" },
  { pos: [9.5, 0.45, -23.5], zone: "center" }, { pos: [15.8, 0.0, 55.0], zone: "south" },
  { pos: [-24.0, 0.0, 42.0], zone: "west" }, { pos: [35.0, 0.0, 48.0], zone: "east" },
];

const NPC_NAMES = [
  "Bowo", "Joko", "Eko", "Hendro", "Sulistyono", "Seto", "Bima", "Yudha",
  "Arjuna", "Gatot", "Wibowo", "Handoko", "Prasetyo", "Kusumo", "Wicaksono", "Sudirman",
  "Kartono", "Pamungkas", "Saputro", "Nugroho", "Santoso", "Utomo", "Susilo", "Wardoyo",
  "Pratama", "Haryanto", "Suwarno", "Supriyadi", "Marjuki", "Subagyo", "Darsono", "Kasno",
];

/**
 * Spawns all zoned town residents with varied scale, walk speed, and modular western attire.
 */
export function spawnTownNPCs(
  scene: THREE.Scene,
  buildingBoxes: THREE.Box3[],
  camera: THREE.Camera,
  getBuildings: () => readonly InteractiveBuilding[]
): NPCController[] {
  const spawns = NPC_SPAWNS.slice(0, QUALITY.maxNPCs);
  return spawns.map((spawn, i) =>
    initNPC(scene, buildingBoxes, camera, {
      name: NPC_NAMES[i] ?? `Resident ${i + 1}`,
      modelIndex: i,
      homeZone: spawn.zone,
      modularAccessory: "random",
      initialPos: spawn.pos,
      scale: 0.83 + (i % 3) * 0.02,
      walkSpeed: 1.55 + (i % 4) * 0.12,
      stationary: false,
      startActivityIndex: i,
      getBuildings,
    })
  );
}

/**
 * Factory function to instantiate, load, and register an NPC in the scene.
 */
function initNPC(
  scene: THREE.Scene,
  buildingBoxes: THREE.Box3[] = [],
  camera?: THREE.Camera,
  options: NPCOptions = {}
): NPCController {
  const collisionWorld = CollisionWorld.getInstance();
  if (buildingBoxes.length > 0 && registeredNPCs.length === 0) {
    collisionWorld.addBoxes(buildingBoxes);
  }

  const mergedOptions: NPCOptions = {
    ...options,
    camera: camera ?? options.camera,
    buildingBoxes,
  };

  const npc = new NPC(
    mergedOptions,
    collisionWorld,
    () => registeredNPCs
  );

  registeredNPCs.push(npc);
  npc.loadModel(scene).catch((err) => {
    console.error(`[initNPC] Failed to load 3D character for ${npc.name}:`, err);
  });

  return npc;
}
