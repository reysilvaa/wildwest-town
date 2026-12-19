import * as THREE from "three";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import type { NPCController } from "@/entities/npc/controller.js";

export class CombatSystem {
  private readonly origin = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly targetPos = new THREE.Vector3();
  private readonly to = new THREE.Vector3();

  constructor(
    private readonly range = 18,
    private readonly coneDot = 0.72
  ) {}

  /** Fires a world-space cone shot from any NPC (on foot or horseback) against all living NPCs. */
  public fireShot(
    shooter: NPCController,
    allTargets: readonly NPCController[],
    onGunshot: (hitPos?: { x: number; y: number; z: number }) => void
  ): NPCController | null {
    if (!shooter.model) return null;
    const root = shooter.model.root;
    root.getWorldPosition(this.origin);
    root.getWorldDirection(this.fwd).setY(0).normalize();

    let hitNpc: NPCController | null = null;
    let bestD = this.range;

    for (let i = 0; i < allTargets.length; i++) {
      const other = allTargets[i]!;
      if (other.id === shooter.id || !other.model?.root.visible || other.getState() === "DEAD") continue;
      other.model.root.getWorldPosition(this.targetPos);
      this.to.copy(this.targetPos).sub(this.origin).setY(0);
      const d = this.to.length();
      if (d > 0.01 && d < bestD && this.to.divideScalar(d).dot(this.fwd) > this.coneDot) {
        bestD = d;
        hitNpc = other;
      }
    }

    if (hitNpc) {
      hitNpc.model!.root.getWorldPosition(this.targetPos);
      hitNpc.knockdown(6.5, this.fwd.clone());
      const bx = this.targetPos.x + this.fwd.x * 0.9;
      const bz = this.targetPos.z + this.fwd.z * 0.9;
      onGunshot({ x: bx, y: getGroundHeightOnly(bx, bz), z: bz });
    } else {
      onGunshot();
    }
    return hitNpc;
  }
}
