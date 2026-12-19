import * as THREE from "three";
import { CollisionWorld } from "@/core/collision.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import { MOVEMENT_CONFIG } from "@/constants/game.js";
import type { LocomotionMode, MoveResult } from "@/types/game.js";

export type { LocomotionMode, MoveResult };

/**
 * Base ground movement object encapsulating acceleration, turning, BVH sliding collision,
 * and exact surface height snapping. Extend to specialize Walk, Run, AimWalk, or Vehicle movement.
 */
export abstract class BaseMovement {
  protected curSpeed = 0;
  protected readonly collision = CollisionWorld.getInstance();

  abstract readonly mode: LocomotionMode;
  abstract readonly maxSpeed: number;
  abstract readonly turnRate: number;
  abstract readonly leanTarget: number;
  readonly accel: number = MOVEMENT_CONFIG.WALK.accel;
  readonly radius: number = MOVEMENT_CONFIG.WALK.radius;

  public reset(): void {
    this.curSpeed = 0;
  }

  public syncSpeed(speed: number): void {
    this.curSpeed = speed;
  }

  public getSpeed(): number {
    return this.curSpeed;
  }

  protected abstract getAnimScale(absSpeed: number, signedSpeed: number): number;

  public step(
    pos: THREE.Vector3,
    rotY: number,
    fwd: number,
    turn: number,
    dt: number,
    isEntityBlocked?: (x: number, z: number) => boolean
  ): MoveResult {
    const nextRotY = turn !== 0 ? rotY + turn * this.turnRate * dt : rotY;
    const targetSpd = fwd === 0 ? 0 : this.maxSpeed * fwd;
    this.curSpeed += (targetSpd - this.curSpeed) * Math.min(1, this.accel * dt);
    const absSpd = Math.abs(this.curSpeed);

    if (absSpd <= 0.08) {
      return {
        x: pos.x,
        y: pos.y,
        z: pos.z,
        rotY: nextRotY,
        speed: this.curSpeed,
        leanAngle: 0,
        mode: "Idle",
        animScale: 1,
        moved: false,
      };
    }

    const dx = Math.sin(nextRotY) * this.curSpeed * dt;
    const dz = Math.cos(nextRotY) * this.curSpeed * dt;
    const { x: nx, z: nz } = this.collision.moveWithSlide(pos.x, pos.y, pos.z, dx, dz, this.radius, isEntityBlocked);
    const ny = this.collision.getExactSurfaceHeight(nx, nz, pos.y, getGroundHeightOnly(nx, nz));

    return {
      x: nx,
      y: ny,
      z: nz,
      rotY: nextRotY,
      speed: this.curSpeed,
      leanAngle: this.leanTarget,
      mode: this.mode,
      animScale: this.getAnimScale(absSpd, this.curSpeed),
      moved: true,
    };
  }
}

export class WalkMovement extends BaseMovement {
  readonly mode: LocomotionMode = "Walk";
  readonly maxSpeed: number = MOVEMENT_CONFIG.WALK.maxSpeed;
  readonly turnRate: number = MOVEMENT_CONFIG.WALK.turnRate;
  readonly leanTarget: number = MOVEMENT_CONFIG.WALK.leanTarget;

  protected getAnimScale(absSpeed: number, signedSpeed: number): number {
    return Math.max(0.45, absSpeed / 2.2) * (signedSpeed < 0 ? -0.85 : 1);
  }
}

export class RunMovement extends WalkMovement {
  override readonly mode: LocomotionMode = "Run";
  override readonly maxSpeed = MOVEMENT_CONFIG.RUN.maxSpeed;
  override readonly leanTarget = MOVEMENT_CONFIG.RUN.leanTarget;

  protected override getAnimScale(absSpeed: number): number {
    return Math.max(1.25, absSpeed / 2.8);
  }
}

export class AimWalkMovement extends WalkMovement {
  override readonly maxSpeed = MOVEMENT_CONFIG.AIM.maxSpeed;
  override readonly turnRate = MOVEMENT_CONFIG.AIM.turnRate;
}

export class HorseTrotMovement extends BaseMovement {
  readonly mode: LocomotionMode = "Walk";
  readonly maxSpeed: number = MOVEMENT_CONFIG.HORSE_TROT.maxSpeed;
  readonly turnRate: number = MOVEMENT_CONFIG.HORSE_TROT.turnRate;
  readonly leanTarget: number = MOVEMENT_CONFIG.HORSE_TROT.leanTarget;
  override readonly accel = MOVEMENT_CONFIG.HORSE_TROT.accel;
  override readonly radius = MOVEMENT_CONFIG.HORSE_TROT.radius;

  protected getAnimScale(absSpeed: number): number {
    return Math.max(0.5, Math.min(1.7, absSpeed / 1.8));
  }
}

export class HorseGallopMovement extends HorseTrotMovement {
  override readonly mode: LocomotionMode = "Run";
  override readonly maxSpeed = MOVEMENT_CONFIG.HORSE_GALLOP.maxSpeed;
  override readonly turnRate = MOVEMENT_CONFIG.HORSE_GALLOP.turnRate;
}
