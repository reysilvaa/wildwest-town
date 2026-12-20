import * as THREE from "three";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { getModelsManifest, loadGLTF } from "@/environment/assets.js";

export interface WardrobeSelection {
  headIdx: number;
  outfitIdx: number;
  hat: boolean;
  heightScale: number;
  buildScale: number;
}

export interface HeadCatalogEntry {
  label: string;
  url: string;
  handsUrl: string;
}

export interface OutfitCatalogEntry {
  label: string;
  urls: string[];
}

const HEAD_LABELS: Record<string, string> = { head_001: "Arthur", head_002: "Jokowi", head_003: "Prabowo" };
const OUTFIT_LABELS: Record<string, string> = { suit_001: "Cowboy", suit_002: "Suit A", suit_003: "Suit B" };

export const WARDROBE_CATALOG: {
  heads: HeadCatalogEntry[];
  outfits: OutfitCatalogEntry[];
  hatUrl: string;
} = {
  heads: [
    { label: "Arthur", url: "/models/npc/heads/head_001.glb?v=2", handsUrl: "/models/npc/hands/hands_002.glb" },
    { label: "Jokowi", url: "/models/npc/heads/head_002.glb?v=2", handsUrl: "/models/npc/hands/hands_002.glb" },
    { label: "Prabowo", url: "/models/npc/heads/head_003.glb?v=2", handsUrl: "/models/npc/hands/hands_003.glb" },
  ],
  outfits: [
    { label: "Cowboy", urls: ["/models/npc/outfits/suit_001.glb"] },
    { label: "Suit A", urls: ["/models/npc/outfits/suit_002.glb?v=3"] },
    { label: "Suit B", urls: ["/models/npc/outfits/suit_003.glb", "/models/npc/footwear/boots_003.glb"] },
    {
      label: "Modular",
      urls: [
        "/models/npc/tops/shirt_001.glb",
        "/models/npc/bottoms/pants_001.glb",
        "/models/npc/footwear/boots_001.glb",
        "/models/npc/accessories/suspenders_001.glb",
      ],
    },
  ],
  hatUrl: "/models/npc/hats/hat_001.glb",
};

let manifestSynced = false;
/** Auto-discovers any newly added heads/outfits/hats from /models/manifest.json (zero hardcoded asset list). */
export async function syncWardrobeFromManifest(): Promise<void> {
  if (manifestSynced) return;
  manifestSynced = true;
  try {
    const { npc } = await getModelsManifest();
    const defaultHands = npc.hands?.find((u) => /hands_002/i.test(u)) ?? npc.hands?.[0] ?? "/models/npc/hands/hands_002.glb";
    if (npc.heads && npc.heads.length > 0) {
      WARDROBE_CATALOG.heads = npc.heads.map((url, idx) => {
        const key = url.split("?")[0]!.split("/").pop()?.replace(/\.glb$/i, "") ?? `head_${idx + 1}`;
        return { label: HEAD_LABELS[key] ?? `Head ${idx + 1}`, url, handsUrl: defaultHands };
      });
    }
    if (npc.outfits && npc.outfits.length > 0) {
      const outfits: OutfitCatalogEntry[] = npc.outfits.map((url, idx) => {
        const key = url.split("?")[0]!.split("/").pop()?.replace(/\.glb$/i, "") ?? `suit_${idx + 1}`;
        const urls = [url];
        if (key === "suit_003") {
          const boots = npc.footwear?.find((u) => /boots_003/i.test(u));
          if (boots) urls.push(boots);
        }
        return { label: OUTFIT_LABELS[key] ?? `Outfit ${idx + 1}`, urls };
      });
      const modularUrls = [npc.tops?.[0], npc.bottoms?.[0], npc.footwear?.[0], npc.accessories?.[0]].filter(
        (u): u is string => Boolean(u)
      );
      if (modularUrls.length > 0) outfits.push({ label: "Modular", urls: modularUrls });
      WARDROBE_CATALOG.outfits = outfits;
    }
    if (npc.hats?.[0]) WARDROBE_CATALOG.hatUrl = npc.hats[0];
  } catch {
    // Keep built-in defaults if manifest fetch fails
  }
}

export function getNPCWardrobeState(root: THREE.Group): WardrobeSelection {
  if (!root.userData.wardrobe) {
    root.userData.wardrobe = {
      headIdx: 0,
      outfitIdx: 0,
      hat: true,
      heightScale: root.scale.y || 0.85,
      buildScale: 1.0,
    } satisfies WardrobeSelection;
  }
  return root.userData.wardrobe as WardrobeSelection;
}

export function applyNPCBodyScale(root: THREE.Group, heightScale: number, buildScale: number): void {
  root.scale.set(heightScale * buildScale, heightScale, heightScale * buildScale);
  const st = getNPCWardrobeState(root);
  st.heightScale = heightScale;
  st.buildScale = buildScale;
}

const SKIN_MAT_RE = /skin|head|face|hand|body|neck|arm|arthur|jokowi|prabowo|avatarhead/i;
const NON_SKIN_RE = /eye|cornea|teeth|lash|hair|hat|shirt|pant|boot|suit|vest|coat|tie|suspender|belt|holster|revolver|lantern|cloth|fabric|leather|metal/i;

const texAvgCache = new Map<string, THREE.Color | null>();

/** Samples the average skin-like RGB of a Three.js texture (cached per texture UUID). */
function sampleTextureAverageColor(tex: THREE.Texture | null | undefined): THREE.Color | null {
  if (!tex?.image) return null;
  if (texAvgCache.has(tex.uuid)) return texAvgCache.get(tex.uuid) ?? null;
  try {
    const img = tex.image as CanvasImageSource & { width?: number; height?: number };
    if (!img.width || !img.height) {
      texAvgCache.set(tex.uuid, null);
      return null;
    }
    const size = 16;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) {
      const pr = data[i]!, pg = data[i + 1]!, pb = data[i + 2]!, pa = data[i + 3]!;
      if (pa < 200 || pr < 45 || (pr > 245 && pg > 245 && pb > 245)) continue;
      if (pr >= pg * 0.95 && pr >= pb) {
        r += pr; g += pg; b += pb; n++;
      }
    }
    const avg = n > 0 ? new THREE.Color(r / (n * 255), g / (n * 255), b / (n * 255)) : null;
    texAvgCache.set(tex.uuid, avg);
    return avg;
  } catch {
    texAvgCache.set(tex.uuid, null);
    return null;
  }
}

function getAverageSkinTone(root: THREE.Object3D, flag: "isHead" | "isHands"): THREE.Color | null {
  let result: THREE.Color | null = null;
  root.traverse((obj) => {
    if (result || !(obj as THREE.Mesh).isMesh || !obj.userData[flag]) return;
    const mats = Array.isArray((obj as THREE.Mesh).material)
      ? ((obj as THREE.Mesh).material as THREE.Material[])
      : [(obj as THREE.Mesh).material as THREE.Material];
    for (const m of mats) {
      if (!(m instanceof THREE.MeshStandardMaterial) || NON_SKIN_RE.test(m.name || "")) continue;
      const avg = sampleTextureAverageColor(m.map);
      if (avg) {
        result = avg;
        return;
      }
    }
  });
  return result;
}

/**
 * Automatically harmonizes skin PBR shading and matches each NPC's hands
 * to their head's sampled skin tone (works for any future NPC/head/hand asset).
 */
export function normalizeNPCSkinMaterials(root: THREE.Object3D): void {
  const headSkin = getAverageSkinTone(root, "isHead");
  const handSkin = getAverageSkinTone(root, "isHands");
  let handCorrection: THREE.Color | null = null;
  if (headSkin && handSkin) {
    const cr = THREE.MathUtils.clamp(headSkin.r / Math.max(handSkin.r, 0.05), 0.68, 1.32);
    const cg = THREE.MathUtils.clamp(headSkin.g / Math.max(handSkin.g, 0.05), 0.68, 1.32);
    const cb = THREE.MathUtils.clamp(headSkin.b / Math.max(handSkin.b, 0.05), 0.68, 1.32);
    handCorrection = new THREE.Color(1, 1, 1).lerp(new THREE.Color(cr, cg, cb), 0.8);
  }

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const isHands = Boolean(mesh.userData.isHands);
    const isHead = Boolean(mesh.userData.isHead);
    const meshName = mesh.name || "";
    if (!isHands && !isHead && NON_SKIN_RE.test(meshName) && !/head|hand|skin|face/i.test(meshName)) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let changed = false;
    const nextMats = mats.map((m) => {
      if (!(m instanceof THREE.MeshStandardMaterial)) return m;
      const matName = m.name || "";
      if (!isHands && NON_SKIN_RE.test(matName)) return m;
      if (!isHands && !isHead && !SKIN_MAT_RE.test(matName) && !SKIN_MAT_RE.test(meshName)) return m;
      const cloned = m.clone();
      cloned.roughness = Math.max(cloned.roughness, 0.76);
      cloned.metalness = 0.0;
      cloned.envMapIntensity = 0.4;
      if (cloned.normalScale) cloned.normalScale.set(0.42, 0.42);
      if (isHands && handCorrection) {
        cloned.color.multiply(handCorrection);
      }
      cloned.needsUpdate = true;
      changed = true;
      return cloned;
    });
    if (changed) {
      mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0]!;
    }
  });
}

  /**
   * Live-swaps an NPC's head, hands, outfit, and hat onto its existing SK_NPC_Base skeleton
   * without interrupting the active AnimationMixer or detaching weapons/lanterns.
   */
  export async function applyNPCWardrobe(root: THREE.Group, next: Partial<WardrobeSelection>): Promise<void> {
    await syncWardrobeFromManifest();
    const st = Object.assign(getNPCWardrobeState(root), next);
    let skeleton: THREE.Skeleton | null = null;
    let attachParent: THREE.Object3D = root;

    root.traverse((c) => {
      if ((c as THREE.SkinnedMesh).isSkinnedMesh && !skeleton) {
        skeleton = (c as THREE.SkinnedMesh).skeleton;
        if (c.parent) attachParent = c.parent;
      }
    });
    if (!skeleton) return;

    const headEntry = WARDROBE_CATALOG.heads[st.headIdx % WARDROBE_CATALOG.heads.length]!;
    const outfitEntry = WARDROBE_CATALOG.outfits[st.outfitIdx % WARDROBE_CATALOG.outfits.length]!;
    const urls: string[] = [headEntry.url, headEntry.handsUrl, ...outfitEntry.urls];
    if (st.hat) urls.push(WARDROBE_CATALOG.hatUrl);

    const loaded = await Promise.all(urls.map((u) => loadGLTF(u).catch(() => null)));

    // Remove old swappable meshes (keep skeleton bones, holster, lantern, and RightHandProp revolver)
    const toRemove: THREE.Object3D[] = [];
    root.traverse((c) => {
      if (!(c as THREE.Mesh).isMesh) return;
      if (c.name === "__inspHl" || c.userData.isLantern || c.userData.isHolster) return;
      let p: THREE.Object3D | null = c;
      while (p && p !== root) {
        if (p.name === "RightHandProp" || p.name === "NPC_Revolver" || /lantern|holster/i.test(p.name)) return;
        p = p.parent;
      }
      toRemove.push(c);
    });
    for (const c of toRemove) c.parent?.remove(c);

    for (let i = 0; i < loaded.length; i++) {
      const gltf = loaded[i];
      if (!gltf?.scene) continue;
      const isHat = st.hat && i === loaded.length - 1;
      const cloned = SkeletonUtils.clone(gltf.scene) as THREE.Group;
      const meshes: THREE.Mesh[] = [];
      cloned.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && !child.name.toLowerCase().includes("icosphere")) {
          meshes.push(child as THREE.Mesh);
        }
      });
      for (const mesh of meshes) {
        if (isHat) mesh.userData.isHat = true;
        if (i === 0) mesh.userData.isHead = true;
        if (i === 1) mesh.userData.isHands = true;
        mesh.castShadow = true;
        mesh.receiveShadow = !/head|eye|teeth|lash|cornea/i.test(mesh.name);
        if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
          const sm = mesh as THREE.SkinnedMesh;
          sm.frustumCulled = false;
          sm.bind(skeleton, sm.bindMatrix);
          attachParent.add(sm);
        } else if (isHat) {
          const hatSocket = root.getObjectByName("Socket_Head_Hat") ?? (skeleton as THREE.Skeleton).getBoneByName("Head_08");
          (hatSocket ?? root).add(mesh);
        } else {
          attachParent.add(mesh);
        }
      }
    }

    normalizeNPCSkinMaterials(root);
    applyNPCBodyScale(root, st.heightScale, st.buildScale);
  }

  export function randomizeNPCWardrobe(root: THREE.Group): Promise<void> {
    return applyNPCWardrobe(root, {
      headIdx: Math.floor(Math.random() * WARDROBE_CATALOG.heads.length),
      outfitIdx: Math.floor(Math.random() * WARDROBE_CATALOG.outfits.length),
      hat: Math.random() < 0.72,
      heightScale: +(0.80 + Math.random() * 0.12).toFixed(2),
      buildScale: +(0.93 + Math.random() * 0.16).toFixed(2),
    });
  }
