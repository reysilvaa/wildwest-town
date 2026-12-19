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
  private surfaceMeshes: THREE.Object3D[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly rayOrigin = new THREE.Vector3();
  private readonly rayDown = new THREE.Vector3(0, -1, 0);
  private static instance: CollisionWorld | null = null;

  constructor() {
    (this.raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
    this.raycaster.far = 2.6;
  }

  public static getInstance(): CollisionWorld {
    if (!CollisionWorld.instance) {
      CollisionWorld.instance = new CollisionWorld();
    }
    return CollisionWorld.instance;
  }

  public setSurfaceMeshes(meshes: THREE.Object3D[]): void {
    this.surfaceMeshes = meshes;
  }

  /**
   * Exact BVH-accelerated downward raycast onto real stairs, wooden porches, and props.
   * Falls back to walkableSurfaces / baseGroundY when no walkable mesh is directly underfoot.
   */
  public getExactSurfaceHeight(x: number, z: number, currentY: number, baseGroundY: number): number {
    let bestY = this.getSurfaceHeight(x, z, baseGroundY);
    if (this.surfaceMeshes.length === 0) return bestY;

    // Cast from 1.1m above feet downward so roofs/awnings overhead are never hit
    this.rayOrigin.set(x, Math.max(currentY, baseGroundY) + 1.1, z);
    this.raycaster.set(this.rayOrigin, this.rayDown);
    const hits = this.raycaster.intersectObjects(this.surfaceMeshes, true);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i]!;
      // Only snap onto reasonably flat walkable surfaces (stairs, porch planks, ground)
      if (h.face && h.face.normal.y < 0.55) continue;
      const hitY = h.point.y;
      if (hitY <= Math.max(currentY, baseGroundY) + 0.65 && hitY > bestY) {
        bestY = hitY;
      }
    }
    return bestY;
  }

  private readonly wallRaycaster = new THREE.Raycaster();
  private readonly wallOrigin = new THREE.Vector3();
  private readonly wallDir = new THREE.Vector3();

  /** BVH-accelerated horizontal wall check at chest height (no invisible AABB walls). */
  public isWallBlocked(x: number, y: number, z: number, dx: number, dz: number, radius: number): boolean {
    if (this.surfaceMeshes.length === 0) return false;
    const len = Math.hypot(dx, dz);
    if (len < 1e-5) return false;
    this.wallOrigin.set(x, y + 0.95, z);
    this.wallDir.set(dx / len, 0, dz / len);
    (this.wallRaycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
    this.wallRaycaster.far = len + radius;
    this.wallRaycaster.set(this.wallOrigin, this.wallDir);
    const hits = this.wallRaycaster.intersectObjects(this.surfaceMeshes, true);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i]!;
      const obj = h.object;
      if (!(obj as THREE.Mesh).isMesh || /wire|cable|line|rope|lantern/i.test(obj.name)) continue;
      if (h.point.y > y + 1.45 || h.point.y < y + 0.25) continue;
      if (!h.face || Math.abs(h.face.normal.y) < 0.55) return true;
    }
    return false;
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
