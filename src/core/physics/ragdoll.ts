import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { getGroundHeightOnly } from "@/core/math/terrain-height.js";
import { CollisionWorld } from "@/core/physics/collision.js";
import { aimBoneWorld } from "@/core/assets/rig.js";
import { WORLD_GRAVITY } from "@/core/constants/game.js";
import { NPC_BONES } from "@/core/constants/rig.js";

let rapierReady: Promise<void> | null = null;
export function initRagdollPhysics(): Promise<void> {
  if (!rapierReady) rapierReady = RAPIER.init();
  return rapierReady;
}

interface LimbLink {
  bone: THREE.Object3D;
  child: THREE.Object3D;
  fromBody: RAPIER.RigidBody;
  toBody: RAPIER.RigidBody;
  restLocalQ: THREE.Quaternion;
  maxSwingRad: number;
}

export interface NPCRagdoll {
  update: (dt: number) => void;
  dispose: () => void;
}

const _pA = new THREE.Vector3();
const _tgt = new THREE.Vector3();
const _dQ = new THREE.Quaternion();
const _goalQ = new THREE.Quaternion();

/**
 * Balanced, anatomically-constrained Rapier3D ragdoll:
 * - Spine-aimed hips + gentle clamped head rest (zero broken-neck or marble-rolling glitches)
 * - Fluid gunshot collapse with clamped elbows/knees settling naturally onto the sand
 */
export async function createNPCRagdoll(
  npcRoot: THREE.Object3D,
  impulseDir?: THREE.Vector3
): Promise<NPCRagdoll | null> {
  await initRagdollPhysics();
  npcRoot.updateMatrixWorld(true);

  const getBone = (name: string) => npcRoot.getObjectByName(name) ?? undefined;
  const hips = getBone("Hips_01");
  const chest = getBone("Spine2_04") ?? getBone("Spine1_03");
  const head = getBone("Head_08");
  const lArm = getBone("LeftArm_013");
  const lFore = getBone("LeftForeArm_014");
  const lHand = getBone(NPC_BONES.leftHand);
  const rArm = getBone("RightArm_039");
  const rFore = getBone("RightForeArm_040");
  const rHand = getBone(NPC_BONES.rightHand);
  const lUpLeg = getBone("LeftUpLeg_063");
  const lLeg = getBone("LeftLeg_064");
  const lFoot = getBone("LeftFoot_065");
  const rUpLeg = getBone("RightUpLeg_068");
  const rLeg = getBone("RightLeg_069");
  const rFoot = getBone("RightFoot_070");

  if (!hips || !chest) return null;

  const world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
  const groundY = getGroundHeightOnly(npcRoot.position.x, npcRoot.position.z);

  // Place ground cuboid top face flush at groundY (limb collider radii provide exact mesh thickness)
  const groundBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(npcRoot.position.x, groundY - 0.1, npcRoot.position.z)
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(12, 0.1, 12).setFriction(0.55).setRestitution(0.04),
    groundBody
  );

  // Add nearby static world boxes (buildings, troughs, props) so ragdoll & hat never clip through obstacles
  const boxes = CollisionWorld.getInstance().getBoxes();
  const bxSize = new THREE.Vector3();
  const bxCenter = new THREE.Vector3();
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    if (
      b.max.x < npcRoot.position.x - 6 || b.min.x > npcRoot.position.x + 6 ||
      b.max.z < npcRoot.position.z - 6 || b.min.z > npcRoot.position.z + 6
    ) continue;
    b.getSize(bxSize);
    b.getCenter(bxCenter);
    if (bxSize.x < 0.05 || bxSize.y < 0.05 || bxSize.z < 0.05) continue;
    const obsBody = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(bxCenter.x, bxCenter.y, bxCenter.z)
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(bxSize.x * 0.5, bxSize.y * 0.5, bxSize.z * 0.5).setFriction(0.7),
      obsBody
    );
  }

  // Self-collision groups:
  // - Group 1 (0x0001): ground & static world obstacles
  // - Group 2 (0x0002): upper joints (elbows/knees) -> collide with ground & obstacles
  // - Group 4 (0x0004): torso (hips/chest) -> collide with ground, obstacles, AND hands/feet
  // - Group 8 (0x0008): extremities (hands/feet/hat) -> collide with ground, obstacles, torso, AND each other
  const TORSO_GROUPS = (0x0004 << 16) | (0x0001 | 0x0008);
  const MID_GROUPS = (0x0002 << 16) | 0x0001;
  const END_GROUPS = (0x0008 << 16) | (0x0001 | 0x0004 | 0x0008);

  const makeNode = (obj: THREE.Object3D, radius: number, mass: number, groups = MID_GROUPS): RAPIER.RigidBody => {
    const wp = obj.getWorldPosition(new THREE.Vector3());
    const rb = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(wp.x, Math.max(groundY + radius, wp.y), wp.z)
        .setLinearDamping(0.55)
        .setAngularDamping(2.8)
    );
    world.createCollider(
      RAPIER.ColliderDesc.ball(radius)
        .setMass(mass)
        .setFriction(0.45)
        .setRestitution(0.04)
        .setCollisionGroups(groups),
      rb
    );
    return rb;
  };

  const connect = (parent: RAPIER.RigidBody, child: RAPIER.RigidBody): void => {
    const pt = parent.translation();
    const ct = child.translation();
    const dx = ct.x - pt.x;
    const dy = ct.y - pt.y;
    const dz = ct.z - pt.z;
    world.createImpulseJoint(
      RAPIER.JointData.spherical({ x: dx * 0.5, y: dy * 0.5, z: dz * 0.5 }, { x: -dx * 0.5, y: -dy * 0.5, z: -dz * 0.5 }),
      parent,
      child,
      true
    );
  };

  const bHips = makeNode(hips, 0.12, 10, TORSO_GROUPS);
  const bChest = makeNode(chest, 0.14, 12, TORSO_GROUPS);
  connect(bHips, bChest);

  const links: LimbLink[] = [];
  const addLimb = (
    rootBody: RAPIER.RigidBody,
    upper: THREE.Object3D | undefined,
    lower: THREE.Object3D | undefined,
    end: THREE.Object3D | undefined,
    r1: number,
    r2: number,
    m1: number,
    m2: number,
    maxUp: number,
    maxLow: number
  ) => {
    if (!upper || !lower) return;
    const bMid = makeNode(lower, r1, m1, MID_GROUPS);
    connect(rootBody, bMid);
    links.push({ bone: upper, child: lower, fromBody: rootBody, toBody: bMid, restLocalQ: upper.quaternion.clone(), maxSwingRad: maxUp });
    if (end) {
      const bEnd = makeNode(end, r2, m2, END_GROUPS);
      connect(bMid, bEnd);
      links.push({ bone: lower, child: end, fromBody: bMid, toBody: bEnd, restLocalQ: lower.quaternion.clone(), maxSwingRad: maxLow });
    }
  };

  // Full natural limb ranges so legs fold onto the sand instead of clipping underground
  addLimb(bChest, lArm, lFore, lHand, 0.07, 0.055, 2.5, 1.5, Math.PI, 1.45);
  addLimb(bChest, rArm, rFore, rHand, 0.07, 0.055, 2.5, 1.5, Math.PI, 1.45);
  addLimb(bHips, lUpLeg, lLeg, lFoot, 0.09, 0.07, 3.0, 1.5, 1.85, 1.65);
  addLimb(bHips, rUpLeg, rLeg, rFoot, 0.09, 0.07, 3.0, 1.5, 1.85, 1.65);

  const hipsRestQ = hips.quaternion.clone();
  const headRestQ = head?.quaternion.clone() ?? null;
  const headTiltSide = (Math.random() < 0.5 ? 1 : -1) * (0.22 + Math.random() * 0.14);

  const dir = impulseDir?.clone().setY(0).normalize() ?? new THREE.Vector3(0, 0, -1).applyQuaternion(npcRoot.quaternion);
  bChest.applyImpulse({ x: dir.x * 42, y: -1.0, z: dir.z * 42 }, true);
  bHips.applyImpulse({ x: dir.x * 10, y: 0.0, z: dir.z * 10 }, true);

  // Nudge raised shooting arm outward & down so it never balances straight up in the air
  const rightSide = new THREE.Vector3(-dir.z, 0, dir.x);
  const rArmLink = links.find((l) => l.bone === rArm);
  if (rArmLink) {
    rArmLink.toBody.applyImpulse({ x: rightSide.x * 3.5, y: -2.2, z: rightSide.z * 3.5 }, true);
  }

  // Pop cowboy hat off into Rapier physics (handles both SkinnedMesh hats and rigid socket hats)
  let hiddenHatSrc: THREE.Object3D | null = null;
  let flyingHat: THREE.Mesh | null = null;
  let hatBody: RAPIER.RigidBody | null = null;
  const sceneRoot = npcRoot.parent;
  if (head && sceneRoot) {
    let foundHat: THREE.Mesh | null = null;
    npcRoot.traverse((c) => {
      if (!foundHat && c.visible && c.userData.isHat && (c as THREE.Mesh).isMesh) {
        foundHat = c as THREE.Mesh;
      }
    });
    if (foundHat) {
      const srcMesh = foundHat as THREE.Mesh;
      hiddenHatSrc = srcMesh;
      srcMesh.visible = false;

      // Build centered static clone of the hat geometry so it tumbles naturally around its own center
      const hatGeo = srcMesh.geometry.clone();
      hatGeo.computeBoundingBox();
      const hatCenter = new THREE.Vector3();
      hatGeo.boundingBox?.getCenter(hatCenter);
      hatGeo.translate(-hatCenter.x, -hatCenter.y, -hatCenter.z);

      const hwPos = head.getWorldPosition(new THREE.Vector3());
      const hwQuat = srcMesh.getWorldQuaternion(new THREE.Quaternion());
      const hwScale = srcMesh.getWorldScale(new THREE.Vector3());

      flyingHat = new THREE.Mesh(hatGeo, srcMesh.material);
      flyingHat.castShadow = srcMesh.castShadow;
      flyingHat.receiveShadow = srcMesh.receiveShadow;
      flyingHat.position.set(hwPos.x, hwPos.y + 0.16, hwPos.z);
      flyingHat.quaternion.copy(hwQuat);
      flyingHat.scale.copy(hwScale);
      sceneRoot.add(flyingHat);

      hatBody = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(hwPos.x, hwPos.y + 0.18, hwPos.z)
          .setRotation({ x: hwQuat.x, y: hwQuat.y, z: hwQuat.z, w: hwQuat.w })
          .setLinearDamping(0.55)
          .setAngularDamping(1.8)
      );
      // Wide flat cuboid matching brim footprint so the hat always settles flat on brim or crown
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.18, 0.05, 0.18)
          .setMass(0.35)
          .setFriction(0.75)
          .setRestitution(0.18)
          .setCollisionGroups(END_GROUPS),
        hatBody
      );
      hatBody.applyImpulse(
        { x: dir.x * 1.4 + (Math.random() - 0.5) * 0.6, y: 1.5, z: dir.z * 1.4 + (Math.random() - 0.5) * 0.6 },
        true
      );
      hatBody.applyTorqueImpulse(
        { x: (Math.random() - 0.5) * 0.14, y: (Math.random() - 0.5) * 0.1, z: (Math.random() - 0.5) * 0.14 },
        true
      );
    }
  }

  let disposed = false;
  let elapsed = 0;

  function update(dt: number): void {
    if (disposed || !hips || !chest) return;
    elapsed += dt;
    if (elapsed > 3.0) return;
    world.timestep = Math.min(dt, 1 / 45);
    world.step();

    const ht = bHips.translation();
    const ct = bChest.translation();
    // Prevent torso from balancing upright above fallen hips (causes legs to clip underground)
    if (elapsed > 0.25 && elapsed < 1.8 && ct.y - ht.y > 0.22) {
      bChest.applyImpulse({ x: dir.x * 3.5, y: -2.5, z: dir.z * 3.5 }, true);
    }
    if (hips.parent) {
      hips.parent.updateWorldMatrix(true, false);
      const localGroundY = getGroundHeightOnly(ht.x, ht.z);
      _pA.set(ht.x, Math.max(localGroundY + 0.14, ht.y), ht.z);
      hips.parent.worldToLocal(_pA);
      hips.position.copy(_pA);
      _tgt.set(ct.x - ht.x, ct.y - ht.y, ct.z - ht.z);
      aimBoneWorld(hips, chest, _tgt, hipsRestQ, 2.2, 0.72);
    }

    if (head && headRestQ) {
      const k = Math.min(1, elapsed / 0.8);
      _dQ.setFromEuler(new THREE.Euler(0.14 * k, headTiltSide * k, headTiltSide * 0.5 * k));
      _goalQ.copy(headRestQ).multiply(_dQ);
      head.quaternion.slerp(_goalQ, 0.3);
    }

    for (let i = 0; i < links.length; i++) {
      const l = links[i]!;
      const ft = l.fromBody.translation();
      const tt = l.toBody.translation();
      const minY = getGroundHeightOnly(tt.x, tt.z) + 0.08;
      _tgt.set(tt.x - ft.x, Math.max(minY, tt.y) - ft.y, tt.z - ft.z);
      aimBoneWorld(l.bone, l.child, _tgt, l.restLocalQ, l.maxSwingRad, 0.55);
    }

    if (flyingHat && hatBody) {
      const hp = hatBody.translation();
      const hr = hatBody.rotation();
      flyingHat.position.set(hp.x, Math.max(getGroundHeightOnly(hp.x, hp.z) + 0.06, hp.y), hp.z);
      flyingHat.quaternion.set(hr.x, hr.y, hr.z, hr.w);
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (flyingHat) {
      flyingHat.parent?.remove(flyingHat);
      flyingHat.geometry.dispose();
      flyingHat = null;
    }
    if (hiddenHatSrc) hiddenHatSrc.visible = true;
    world.free();
  }

  return { update, dispose };
}
