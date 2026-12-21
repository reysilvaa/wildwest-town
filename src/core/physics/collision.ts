import * as THREE from "three";
import { WORLD_BOUNDS } from "@/core/constants/game.js";

export function isIgnoredCollisionMesh(obj: THREE.Object3D): boolean {
  const m = obj as THREE.Mesh;
  if (!m.isMesh || !m.visible) return true;
  if (/shaft|backdrop|__insp|wire|cable|line|rope|lantern|shadow|glow/i.test(m.name)) return true;
  const mat = Array.isArray(m.material) ? m.material[0] : m.material;
  return Boolean(mat && mat.transparent && mat.opacity < 0.85);
}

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

  public getStaticBoxes(): readonly THREE.Box3[] {
    return this.staticBoxes;
  }

  public getWalkableSurfaces(): readonly WalkableSurface[] {
    return this.walkableSurfaces;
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

  private readonly wallRaycaster = Object.assign(new THREE.Raycaster(), { firstHitOnly: true });
  private readonly wallOrigin = new THREE.Vector3();
  private readonly wallDir = new THREE.Vector3();
  private readonly wallHits: THREE.Intersection[] = [];
  private readonly wallOffsets = [0.55, 1.05] as const;
  private readonly slideOut = { x: 0, z: 0 };

  /** BVH-accelerated horizontal wall/prop check at knee & chest height (ignores shafts/wires/helpers). */
  public isWallBlocked(x: number, y: number, z: number, dx: number, dz: number, radius: number): boolean {
    if (this.surfaceMeshes.length === 0) return false;
    const len = Math.hypot(dx, dz);
    if (len < 1e-5) return false;
    this.wallDir.set(dx / len, 0, dz / len);
    this.wallRaycaster.far = len + radius;
    for (let o = 0; o < this.wallOffsets.length; o++) {
      this.wallOrigin.set(x, y + this.wallOffsets[o]!, z);
      this.wallRaycaster.set(this.wallOrigin, this.wallDir);
      this.wallHits.length = 0;
      const hits = this.wallRaycaster.intersectObjects(this.surfaceMeshes, true, this.wallHits);
      for (let i = 0; i < hits.length; i++) {
        const h = hits[i]!;
        if (isIgnoredCollisionMesh(h.object)) continue;
        if (h.point.y > y + 1.45 || h.point.y < y + 0.25) continue;
        if (!h.face || Math.abs(h.face.normal.y) < 0.55) return true;
      }
    }
    return false;
  }

  /** Reusable axis-sliding horizontal step for both player-controlled NPCs and mounted horses. */
  public moveWithSlide(
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    radius: number,
    isEntityBlocked?: (cx: number, cz: number) => boolean
  ): { x: number; z: number } {
    const candX = THREE.MathUtils.clamp(x + dx, WORLD_BOUNDS.MIN, WORLD_BOUNDS.MAX);
    const candZ = THREE.MathUtils.clamp(z + dz, WORLD_BOUNDS.MIN, WORLD_BOUNDS.MAX);
    const nx = !this.isWallBlocked(x, y, z, dx, 0, radius) && !isEntityBlocked?.(candX, z) ? candX : x;
    const nz = !this.isWallBlocked(nx, y, z, 0, dz, radius) && !isEntityBlocked?.(nx, candZ) ? candZ : z;
    this.slideOut.x = nx;
    this.slideOut.z = nz;
    return this.slideOut;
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
