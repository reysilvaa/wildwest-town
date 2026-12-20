import * as THREE from "three";
import { getModelsManifest, loadGLTF } from "@/environment/assets.js";
import { aimBoneLocal } from "@/core/rig.js";

const SKIP_TRACK = /hand|thumb|index|middle|ring|pinky|forearm[12]|\.00[123]/i;
let sharedAnimCachePromise: Promise<Map<string, THREE.AnimationClip[]>> | null = null;

function filterTracks(clip: THREE.AnimationClip): THREE.AnimationClip {
  const cloned = clip.clone();
  cloned.tracks = cloned.tracks.filter(
    (t) =>
      !SKIP_TRACK.test(t.name) &&
      (t.name.endsWith(".quaternion") ||
        t.name.endsWith(".rotation") ||
        (/hips/i.test(t.name) && (t.name.endsWith(".position") || t.name.endsWith(".translation"))))
  );
  return cloned;
}

export async function getSharedNPCAnimations(): Promise<Map<string, THREE.AnimationClip[]>> {
  if (sharedAnimCachePromise) return sharedAnimCachePromise;

  sharedAnimCachePromise = (async () => {
    const { animations } = await getModelsManifest();
    const map = new Map<string, THREE.AnimationClip[]>([
      ["Idle", []],
      ["Walk", []],
      ["Run", []],
      ["Wave", []],
      ["Sit", []],
      ["Work", []],
      ["PistolIdle", []],
      ["PistolWalk", []],
      ["PistolShoot", []],
      ["Hit", []],
      ["Dead", []],
    ]);
    const entries = Object.entries(animations.npc);
    const byPrefix = (re: RegExp) => entries.filter(([k]) => re.test(k)).map(([, u]) => `${u}?v=2`);
    const groups: Array<[string, string[]]> = [
      ["Idle", byPrefix(/^idle_(001|002|003|004|006)/i)],
      ["Walk", byPrefix(/^walk/i)],
      ["Run", byPrefix(/^(run|jog)/i)],
      ["Wave", byPrefix(/^(wave|greet)/i)],
      ["Sit", byPrefix(/^sit/i)],
      ["Work", byPrefix(/^(guitar|chop|hammer)/i)],
      ["PistolIdle", byPrefix(/^pistol_idle/i)],
      ["PistolWalk", byPrefix(/^pistol_walk/i)],
      ["PistolShoot", byPrefix(/^pistol_shoot/i)],
      ["Hit", byPrefix(/^hit/i)],
      ["Dead", byPrefix(/^dead/i)],
    ];

    await Promise.all(
      groups.flatMap(([groupName, urls]) =>
        urls.map((url) =>
          loadGLTF(url)
            .then((gltf) => {
              const clip = gltf.animations?.[0];
              if (clip) {
                clip.name = groupName;
                map.get(groupName)!.push(filterTracks(clip));
              }
            })
            .catch(() => null)
        )
      )
    );
    return map;
  })();

  return sharedAnimCachePromise;
}

const COLT_URL = "/models/props/colt_peacemaker.glb?v=3";
let coltTemplatePromise: Promise<THREE.Group | null> | null = null;

function getColtTemplate(): Promise<THREE.Group | null> {
  if (!coltTemplatePromise) {
    coltTemplatePromise = loadGLTF(COLT_URL)
      .then((gltf) => {
        const g = gltf.scene;
        g.traverse((c) => {
          if ((c as THREE.Mesh).isMesh) {
            c.castShadow = true;
            c.receiveShadow = true;
          }
        });
        return g;
      })
      .catch(() => null);
  }
  return coltTemplatePromise;
}

function getOrCreateRightHandPropSocket(root: THREE.Group): THREE.Group | null {
  const existing = root.getObjectByName("RightHandProp") as THREE.Group | undefined;
  if (existing) return existing;
  const hand = root.getObjectByName("RightHand_043");
  if (!hand) return null;

  // Normalized weapon socket: colt_peacemaker.glb already has origin at handgrip, scale (1,1,1), rotation (0,0,0).
  const socket = new THREE.Group();
  socket.name = "RightHandProp";
  socket.position.set(0, 0.08, 0);
  hand.add(socket);
  return socket;
}

function getOrCreateRevolver(root: THREE.Group): THREE.Group | null {
  const existing = root.getObjectByName("NPC_Revolver") as THREE.Group | undefined;
  if (existing) return existing;
  const socket = getOrCreateRightHandPropSocket(root);
  if (!socket) return null;

  const gun = new THREE.Group();
  gun.name = "NPC_Revolver";
  gun.visible = false;
  socket.add(gun);

  void getColtTemplate().then((tpl) => {
    if (!tpl) return;
    gun.add(tpl.clone(true));
  });
  return gun;
}

export function setNPCRevolverVisible(root: THREE.Group, visible: boolean): void {
  const gun = getOrCreateRevolver(root);
  if (gun) gun.visible = visible;
}

/**
 * No-op bone override: root-level banking & lean handle turn feel cleanly without fighting AnimationMixer.
 */
export function applyNPCTurnLead(_root: THREE.Group, _turnNorm: number, _bankAngle = 0): void {
  // Intentionally left to AnimationMixer + root lean/bank to prevent per-frame Euler accumulation jitter.
}

export function applyNPCStandoffPose(root: THREE.Group, mode: "none" | "ready" | "draw"): void {
  setNPCRevolverVisible(root, mode !== "none");
  if (mode === "none") return;
  const rArm = root.getObjectByName("RightArm_039") ?? undefined;
  const rFore = root.getObjectByName("RightForeArm_040") ?? undefined;
  const rHand = root.getObjectByName("RightHand_043") ?? undefined;
  const lArm = root.getObjectByName("LeftArm_013") ?? undefined;
  const lFore = root.getObjectByName("LeftForeArm_014") ?? undefined;

  if (mode === "ready") {
    aimBoneLocal(root, rArm, rFore, -0.32, -0.88, -0.18);
    aimBoneLocal(root, rFore, rHand, -0.12, -0.45, 0.88);
    aimBoneLocal(root, lArm, lFore, 0.35, -0.92, 0.12);
  } else if (mode === "draw") {
    aimBoneLocal(root, rArm, rFore, -0.05, 0.04, 1.0);
    aimBoneLocal(root, rFore, rHand, -0.02, 0.02, 1.0);
    aimBoneLocal(root, lArm, lFore, 0.38, -0.88, -0.15);
  }
  poseRightHandGrip(root);
}

/** Separated wrist & finger armature pose for gun grip (sets absolute local rotations, never accumulates). */
export function poseRightHandGrip(
  root: THREE.Group,
  wrist: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 },
  fingerCurl = 1.15,
  triggerCurl = 0.65
): void {
  const hand = root.getObjectByName("RightHand_043");
  if (hand) {
    hand.rotation.set(wrist.x, wrist.y, wrist.z);
  }
  root.traverse((o) => {
    const n = o.name;
    if (/RightHand(Middle|Ring|Pinky)[123]/i.test(n)) {
      o.rotation.set(fingerCurl, 0, 0);
    } else if (/RightHandIndex[123]/i.test(n)) {
      o.rotation.set(triggerCurl, 0, 0);
    } else if (/RightHandThumb[123]/i.test(n)) {
      o.rotation.set(0.45, 0.35, -0.35);
    }
  });
}
