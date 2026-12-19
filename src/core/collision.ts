import * as THREE from "three";

export interface SeparableEntity {
  id: string;
  getPosition: () => THREE.Vector3;
  isPaused?: () => boolean;
  model?: { root: THREE.Object3D } | null;
  radius?: number;
  fixed?: boolean;
}

export interface WalkableSurface {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  topY: number;
}

/**
 * Single Source of Truth (SSOT) Collision World for static obstacles, walkable decks, and dynamic entity separation.
 */
export class CollisionWorld {
  private readonly staticBoxes: THREE.Box3[] = [];
  private readonly walkableSurfaces: WalkableSurface[] = [];
  private static instance: CollisionWorld | null = null;

  public static getInstance(): CollisionWorld {
    if (!CollisionWorld.instance) {
      CollisionWorld.instance = new CollisionWorld();
    }
    return CollisionWorld.instance;
  }

  public addBox(box: THREE.Box3): void {
    this.staticBoxes.push(box);
  }

  public addWalkableSurface(surface: WalkableSurface): void {
    this.walkableSurfaces.push(surface);
  }

  /**
   * Returns highest walkable deck/porch surface height at (x, z), or baseGroundY if on sand. Zero allocations.
   */
  public getSurfaceHeight(x: number, z: number, baseGroundY: number): number {
    let bestY = baseGroundY;
    for (let i = 0; i < this.walkableSurfaces.length; i++) {
      const s = this.walkableSurfaces[i]!;
      if (x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ && s.topY > bestY) {
        bestY = s.topY;
      }
    }
    return bestY;
  }

  public addBoxes(boxes: THREE.Box3[]): void {
    for (const b of boxes) {
      this.staticBoxes.push(b);
    }
  }

  public getBoxes(): readonly THREE.Box3[] {
    return this.staticBoxes;
  }

  public async loadStaticBoxes(url = "/models/npc_data.json"): Promise<THREE.Box3[]> {
    try {
      const res = await fetch(url);
      if (!res.ok) return [];
      const data = await res.json();
      if (Array.isArray(data.staticBoxes)) {
        for (const b of data.staticBoxes) {
          if (b.min && b.max) {
            this.staticBoxes.push(
              new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))
            );
          }
        }
      }
    } catch (err) {
      console.warn("[CollisionWorld] Failed to load static collision boxes:", err);
    }
    return this.staticBoxes;
  }

  public queryNearbyBoxes(x: number, z: number, range: number, out: THREE.Box3[]): THREE.Box3[] {
    out.length = 0;
    const minX = x - range;
    const maxX = x + range;
    const minZ = z - range;
    const maxZ = z + range;
    for (let i = 0; i < this.staticBoxes.length; i++) {
      const b = this.staticBoxes[i]!;
      if (minX <= b.max.x && maxX >= b.min.x && minZ <= b.max.z && maxZ >= b.min.z) {
        out.push(b);
      }
    }
    return out;
  }

  /**
   * Check if a sphere/cylinder footprint intersects any static world box.
   */
  public checkPointCollision(pos: THREE.Vector3, radius = 0.46, boxes: readonly THREE.Box3[] = this.staticBoxes): boolean {
    const minX = pos.x - radius;
    const maxX = pos.x + radius;
    const stepHeight = 0.55; // Low steps/porches up to 0.55m are walkable, not blocking walls
    const minY = pos.y + stepHeight;
    const maxY = pos.y + 1.75;
    const minZ = pos.z - radius;
    const maxZ = pos.z + radius;

    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]!;
      if (
        minX <= b.max.x && maxX >= b.min.x &&
        minY <= b.max.y && maxY >= b.min.y &&
        minZ <= b.max.z && maxZ >= b.min.z
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Pushes a position out of all intersecting static collision boxes.
   */
  public resolvePenetration(pos: THREE.Vector3, radius = 0.46): void {
    const minY = pos.y + 0.55;
    const maxY = pos.y + 1.75;
    for (let i = 0; i < this.staticBoxes.length; i++) {
      const box = this.staticBoxes[i]!;
      if (
        minY <= box.max.y &&
        maxY >= box.min.y &&
        pos.x + radius > box.min.x &&
        pos.x - radius < box.max.x &&
        pos.z + radius > box.min.z &&
        pos.z - radius < box.max.z
      ) {
        const overlapX1 = pos.x + radius - box.min.x;
        const overlapX2 = box.max.x - (pos.x - radius);
        const overlapZ1 = pos.z + radius - box.min.z;
        const overlapZ2 = box.max.z - (pos.z - radius);

        const minX = Math.min(overlapX1, overlapX2);
        const minZ = Math.min(overlapZ1, overlapZ2);

        if (minX < minZ) {
          if (overlapX1 < overlapX2) pos.x = box.min.x - radius;
          else pos.x = box.max.x + radius;
        } else {
          if (overlapZ1 < overlapZ2) pos.z = box.min.z - radius;
          else pos.z = box.max.z + radius;
        }
      }
    }
  }

  /**
   * Mutual separation between entities with 1.4m clearance to prevent overlapping models.
   */
  public resolveEntitySeparation(entities: SeparableEntity[], minDist = 1.4): void {
    const defaultRadius = minDist * 0.5;

    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < entities.length; i++) {
        const a = entities[i];
        if (!a || (a.model && !a.model.root.visible)) continue;
        const posA = a.getPosition();
        const rA = a.radius ?? defaultRadius;

        for (let j = i + 1; j < entities.length; j++) {
          const b = entities[j];
          if (!b || (b.model && !b.model.root.visible)) continue;
          if (a.fixed && b.fixed) continue;
          const posB = b.getPosition();
          const rB = b.radius ?? defaultRadius;
          const pairMin = rA + rB;

          const dx = posA.x - posB.x;
          const dz = posA.z - posB.z;
          const dSq = dx * dx + dz * dz;

          if (dSq < pairMin * pairMin && dSq > 0.00001) {
            const d = Math.sqrt(dSq);
            const overlap = Math.min(0.15, pairMin - d);
            let nx = dx / d;
            let nz = dz / d;

            // Step sideways around fixed entities (horses) instead of dragging head-on
            const fixedEnt = a.fixed ? a : b.fixed ? b : null;
            if (fixedEnt?.model) {
              const yaw = fixedEnt.model.root.rotation.y;
              const sideX = Math.cos(yaw);
              const sideZ = -Math.sin(yaw);
              const sign = (a.fixed ? -(dx * sideX + dz * sideZ) : dx * sideX + dz * sideZ) >= 0 ? 1 : -1;
              nx = sideX * sign * (a.fixed ? -1 : 1);
              nz = sideZ * sign * (a.fixed ? -1 : 1);
            }

            const wA = a.fixed ? 0 : b.fixed ? 1 : 0.5;
            const wB = b.fixed ? 0 : a.fixed ? 1 : 0.5;

            if (wA > 0) {
              posA.x += nx * overlap * wA;
              posA.z += nz * overlap * wA;
              this.resolvePenetration(posA);
            }
            if (wB > 0) {
              posB.x -= nx * overlap * wB;
              posB.z -= nz * overlap * wB;
              this.resolvePenetration(posB);
            }

            if (a.model) {
              a.model.root.position.x = posA.x;
              a.model.root.position.z = posA.z;
            }
            if (b.model) {
              b.model.root.position.x = posB.x;
              b.model.root.position.z = posB.z;
            }
          }
        }
      }
    }
  }
}
