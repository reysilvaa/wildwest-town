import * as THREE from "three";

export interface WalkableSurface {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  topY: number;
}

/**
 * Lightweight static geometry registry for walkable porches/decks and tumbleweed/obstacle bounds.
 * Dynamic movement, pathfinding, and crowd avoidance live in CrowdWorld (Recast/DetourCrowd).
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

  public addBoxes(boxes: THREE.Box3[]): void {
    for (const b of boxes) this.staticBoxes.push(b);
  }

  public getBoxes(): readonly THREE.Box3[] {
    return this.staticBoxes;
  }

  public addWalkableSurface(surface: WalkableSurface): void {
    this.walkableSurfaces.push(surface);
  }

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
}
