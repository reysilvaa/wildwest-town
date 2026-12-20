import type * as THREE from "three";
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
    ]);
    const groups: Array<[string, string[]]> = [
      ["Idle", Object.entries(animations.npc).filter(([k]) => k.startsWith("idle")).map(([, u]) => u)],
      ["Walk", Object.entries(animations.npc).filter(([k]) => k.startsWith("walk")).map(([, u]) => u)],
      ["Run", Object.entries(animations.npc).filter(([k]) => k.startsWith("run")).map(([, u]) => `${u}?v=2`)],
      ["Wave", Object.entries(animations.npc).filter(([k]) => k.startsWith("wave")).map(([, u]) => u)],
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

export function applyNPCStandoffPose(root: THREE.Group, mode: "none" | "ready" | "draw"): void {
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
}
