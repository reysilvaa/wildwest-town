import type * as THREE from "three";
import type { AudioSystem } from "@/core/audio.js";
import type { InteractiveBuilding } from "@/environment/world/town.js";
import type { NPCController } from "@/entities/npc/controller.js";
import { SPATIAL_AUDIO_CONFIG } from "@/constants/game.js";

export class SpatialAudioSystem {
  constructor(private readonly windmills: readonly [number, number][] = SPATIAL_AUDIO_CONFIG.WINDMILLS) {}

  /** Updates proximity-based spatial ambience (saloon, windmills, crowd chatter, footsteps). */
  public update(
    cameraPos: THREE.Vector3,
    controlsTarget: THREE.Vector3,
    buildings: readonly InteractiveBuilding[],
    npcs: readonly NPCController[],
    audio: AudioSystem
  ): void {
    let closestSaloon = Infinity;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i]!;
      if (/saloon/i.test(b.label)) {
        const d = cameraPos.distanceTo(b.entryPos);
        if (d < closestSaloon) closestSaloon = d;
      }
    }
    audio.updateSaloon(closestSaloon);

    let closestWindmill = Infinity;
    for (let i = 0; i < this.windmills.length; i++) {
      const [wx, wz] = this.windmills[i]!;
      const d = Math.hypot(cameraPos.x - wx, cameraPos.z - wz);
      if (d < closestWindmill) closestWindmill = d;
    }
    audio.updateWindmill(closestWindmill);

    let nearbyNPCs = 0;
    let closestWalkingDist = Infinity;
    for (let i = 0; i < npcs.length; i++) {
      const n = npcs[i];
      if (!n?.model?.root.visible) continue;
      const p = n.getPosition();
      const minSq = Math.min(cameraPos.distanceToSquared(p), controlsTarget.distanceToSquared(p));
      if (minSq < SPATIAL_AUDIO_CONFIG.CROWD_RADIUS_SQ) nearbyNPCs++;
      if (n.getState() === "WALK" && minSq < SPATIAL_AUDIO_CONFIG.FOOTSTEP_RADIUS_SQ) {
        const d = Math.sqrt(minSq);
        if (d < closestWalkingDist) closestWalkingDist = d;
      }
    }
    audio.updateCrowd(nearbyNPCs);
    audio.updateFootsteps(closestWalkingDist);
  }
}

const defaultSpatialAudio = new SpatialAudioSystem();
export const updateSpatialAudio = (
  cameraPos: THREE.Vector3,
  controlsTarget: THREE.Vector3,
  buildings: readonly InteractiveBuilding[],
  npcs: readonly NPCController[],
  audio: AudioSystem
): void => defaultSpatialAudio.update(cameraPos, controlsTarget, buildings, npcs, audio);
