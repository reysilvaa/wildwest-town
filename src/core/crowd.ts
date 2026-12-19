import * as THREE from "three";
import { Crowd, type CrowdAgent, type CrowdAgentParams, init } from "@recast-navigation/core";
import { threeToSoloNavMesh } from "@recast-navigation/three";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";

export interface AgentRegistration {
  id: string;
  getPosition: () => THREE.Vector3;
  params: Partial<CrowdAgentParams>;
  getTarget?: () => THREE.Vector3 | null;
  isActive?: () => boolean;
}

const DEFAULT_AGENT_FLAGS = 1 | 2 | 4 | 8 | 16; // anticipate turns + opt vis + opt topo + RVO obstacle avoidance + separation

/**
 * Single Source of Truth (SSOT) NavMesh + DetourCrowd manager for all dynamic NPCs & patrol horses.
 * Replaces ad-hoc steering/pushback with Recast/Detour RVO crowd avoidance and shortest-path navigation.
 */
export class CrowdWorld {
  private static instance: CrowdWorld | null = null;
  private crowd: Crowd | null = null;
  private readonly agents = new Map<string, CrowdAgent>();
  private readonly pending = new Map<string, AgentRegistration>();
  private initialized = false;
  private initializing = false;

  public static getInstance(): CrowdWorld {
    if (!CrowdWorld.instance) CrowdWorld.instance = new CrowdWorld();
    return CrowdWorld.instance;
  }

  public isReady(): boolean {
    return this.initialized && this.crowd !== null;
  }

  /**
   * Builds a solo NavMesh directly from the actual town 3D geometry (buildings, troughs, wheels, fences)
   * plus a walkable ground plane, then boots DetourCrowd.
   */
  public async initFromScene(townRoot: THREE.Object3D): Promise<boolean> {
    if (this.initialized || this.initializing) return this.initialized;
    this.initializing = true;

    try {
      await init();

      const meshes: THREE.Mesh[] = [];
      const tempGeos: THREE.BufferGeometry[] = [];
      const mat = new THREE.MeshBasicMaterial();

      // Walkable terrain-matched ground mesh (coarse 24x28 grid = fast voxelization)
      const groundGeo = new THREE.PlaneGeometry(150, 170, 24, 28);
      groundGeo.rotateX(-Math.PI / 2);
      const posAttr = groundGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < posAttr.count; i++) {
        const wx = posAttr.getX(i) + 8;
        const wz = posAttr.getZ(i) + 16;
        posAttr.setY(i, getGroundHeightOnly(wx, wz));
      }
      groundGeo.computeVertexNormals();
      const groundMesh = new THREE.Mesh(groundGeo, mat);
      groundMesh.position.set(8, 0, 16);
      groundMesh.updateMatrixWorld(true);
      tempGeos.push(groundGeo);
      meshes.push(groundMesh);

      // Build lightweight 12-tri Box3 proxies from actual town props/buildings (50x faster than high-poly GLBs)
      townRoot.updateMatrixWorld(true);
      const box = new THREE.Box3();
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
      tempGeos.push(unitBoxGeo);

      for (let i = 0; i < townRoot.children.length; i++) {
        const group = townRoot.children[i]!;
        if (!group.visible) continue;
        box.setFromObject(group);
        if (box.isEmpty()) continue;
        box.getSize(size);
        box.getCenter(center);
        // Skip tiny decorative items (<0.25m) or flat ground decals (<0.32m tall)
        if (Math.max(size.x, size.z) < 0.25 || box.max.y < 0.32) continue;

        const proxy = new THREE.Mesh(unitBoxGeo, mat);
        proxy.position.copy(center);
        proxy.scale.set(size.x, Math.max(size.y, 1.8), size.z);
        proxy.updateMatrixWorld(true);
        meshes.push(proxy);
      }

      const { success, navMesh } = threeToSoloNavMesh(meshes, {
        cs: 0.35,
        ch: 0.25,
        walkableSlopeAngle: 35,
        walkableHeight: 7,
        walkableClimb: 2,
        walkableRadius: 2,
        maxEdgeLen: 24,
        maxSimplificationError: 1.3,
        minRegionArea: 8,
        mergeRegionArea: 20,
        detailSampleDist: 6,
        detailSampleMaxError: 1,
      });

      for (const g of tempGeos) g.dispose();
      mat.dispose();

      if (!success || !navMesh) {
        console.warn("[CrowdWorld] NavMesh generation failed, keeping fallback collision.");
        this.initializing = false;
        return false;
      }

      this.crowd = new Crowd(navMesh, { maxAgents: 64, maxAgentRadius: 1.05 });
      this.initialized = true;
      this.initializing = false;

      // Flush agents that registered before town finished loading
      for (const reg of this.pending.values()) {
        this.addAgentNow(reg);
      }
      this.pending.clear();
      return true;
    } catch (err) {
      console.warn("[CrowdWorld] Failed to initialize Recast/DetourCrowd:", err);
      this.initializing = false;
      return false;
    }
  }

  private closestNavPoint(x: number, z: number): { x: number; y: number; z: number } | null {
    if (!this.crowd) return null;
    const y = getGroundHeightOnly(x, z);
    const res = this.crowd.navMeshQuery.findClosestPoint({ x, y, z });
    return res.success ? res.point : null;
  }

  private addAgentNow(reg: AgentRegistration): CrowdAgent | null {
    if (!this.crowd) return null;
    if (reg.isActive && !reg.isActive()) return null;
    if (this.agents.has(reg.id)) return this.agents.get(reg.id)!;

    const p = reg.getPosition();
    const snapped = this.closestNavPoint(p.x, p.z) ?? { x: p.x, y: getGroundHeightOnly(p.x, p.z), z: p.z };
    const radius = reg.params.radius ?? 0.34;

    const agent = this.crowd.addAgent(snapped, {
      radius,
      height: reg.params.height ?? 1.75,
      maxAcceleration: reg.params.maxAcceleration ?? 6.0,
      maxSpeed: reg.params.maxSpeed ?? 1.15,
      collisionQueryRange: radius * 12,
      pathOptimizationRange: radius * 24,
      separationWeight: reg.params.separationWeight ?? 1.2,
      updateFlags: DEFAULT_AGENT_FLAGS,
      obstacleAvoidanceType: 3,
      ...reg.params,
    });

    this.agents.set(reg.id, agent);
    const target = reg.getTarget?.();
    if (target) {
      this.setTarget(reg.id, target);
    }
    return agent;
  }

  public registerAgent(reg: AgentRegistration): CrowdAgent | null {
    if (this.crowd) return this.addAgentNow(reg);
    this.pending.set(reg.id, reg);
    return null;
  }

  public removeAgent(id: string): void {
    this.pending.delete(id);
    const agent = this.agents.get(id);
    if (agent && this.crowd) {
      this.crowd.removeAgent(agent);
      this.agents.delete(id);
    }
  }

  public getAgent(id: string): CrowdAgent | null {
    return this.agents.get(id) ?? null;
  }

  public setTarget(id: string, target: THREE.Vector3): void {
    const agent = this.agents.get(id);
    if (!agent || !this.crowd) return;
    const snapped = this.closestNavPoint(target.x, target.z);
    if (snapped) agent.requestMoveTarget(snapped);
  }

  public stopAgent(id: string): void {
    const agent = this.agents.get(id);
    if (!agent) return;
    agent.resetMoveTarget();
  }

  public teleportAgent(id: string, pos: THREE.Vector3): void {
    const agent = this.agents.get(id);
    if (!agent || !this.crowd) return;
    const snapped = this.closestNavPoint(pos.x, pos.z);
    if (snapped) agent.teleport(snapped);
  }

  public setMaxSpeed(id: string, maxSpeed: number): void {
    const agent = this.agents.get(id);
    if (!agent) return;
    agent.maxSpeed = maxSpeed;
  }

  public update(dt: number): void {
    if (!this.crowd) return;
    this.crowd.update(Math.min(dt, 0.1));
  }
}
