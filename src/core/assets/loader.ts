import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { getCachedModel, saveCachedModel } from "@/core/assets/asset-cache.js";
import { createPriorityQueue } from "@/core/assets/load-queue.js";
import { applyShadows } from "@/core/assets/model-utils.js";
import { DATA_URLS } from "@/core/constants/game.js";

export interface ModelsManifest {
  buildings: Record<string, string>;
  structures: Record<string, string>;
  kit?: Record<string, string>;
  props: Record<string, string>;
  animals: Record<string, string>;
  environment: Record<string, string>;
  animations: {
    npc: Record<string, string>;
    horse: Record<string, string>;
  };
  npc: {
    characters: string[];
    heads?: string[];
    hands?: string[];
    outfits?: string[];
    tops?: string[];
    bottoms?: string[];
    footwear?: string[];
    accessories?: string[];
    hats: string[];
    holsters: string[];
    lanterns: string[];
  };
}

export type AssetKey = string;

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath("/draco/");
const sharedLoader = new GLTFLoader();
sharedLoader.setDRACOLoader(dracoLoader);
const gltfQueue = createPriorityQueue<GLTF>(12);
const assetCache = new Map<AssetKey, THREE.Group>();
let manifestPromise: Promise<ModelsManifest> | null = null;
let flatLookupPromise: Promise<Map<string, string>> | null = null;

/**
 * Loads and caches /models/manifest.json (Single Source of Truth for all 3D models).
 */
export function getModelsManifest(): Promise<ModelsManifest> {
  if (!manifestPromise) {
    manifestPromise = fetch(DATA_URLS.manifest)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load /models/manifest.json (${res.status})`);
        return res.json() as Promise<ModelsManifest>;
      })
      .catch((err) => {
        manifestPromise = null;
        throw err;
      });
  }
  return manifestPromise;
}

function getAssetUrlMap(): Promise<Map<string, string>> {
  if (!flatLookupPromise) {
    flatLookupPromise = getModelsManifest().then((m) => {
      const map = new Map<string, string>();
      for (const group of [m.buildings, m.structures, m.kit ?? {}, m.props, m.animals, m.environment, m.animations.npc, m.animations.horse]) {
        for (const [key, url] of Object.entries(group)) {
          map.set(key, url);
        }
      }
      return map;
    });
  }
  return flatLookupPromise;
}

export async function resolveAssetUrl(keyOrUrl: AssetKey): Promise<string> {
  if (keyOrUrl.startsWith("/") || keyOrUrl.startsWith("http")) return keyOrUrl;
  const resolved = (await getAssetUrlMap()).get(keyOrUrl);
  if (!resolved) {
    throw new Error(`[assets] Unknown asset key "${keyOrUrl}" not found in /models/manifest.json`);
  }
  return resolved;
}

async function fetchModelWithCache(url: string): Promise<GLTF> {
  const bypassCache = typeof window !== "undefined" && window.location.search.includes("nocache");
  if (bypassCache) return sharedLoader.loadAsync(url);

  const basePath = url.slice(0, url.lastIndexOf("/") + 1);
  const cachedBuf = await getCachedModel(url);
  if (cachedBuf) return sharedLoader.parseAsync(cachedBuf, basePath);

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url} (${res.status})`);
  const buf = await res.arrayBuffer();
  void saveCachedModel(url, buf.slice(0));
  return sharedLoader.parseAsync(buf, basePath);
}

/**
 * Shared cached GLTF loader with priority concurrency pool + persistent browser cache.
 */
export function loadGLTF(url: string, priority = 0): Promise<GLTF> {
  return gltfQueue.enqueue(url, priority, () => fetchModelWithCache(url));
}

/**
 * Safely loads a GLTF when URL is present, returning null on missing URL or load failure.
 */
export function loadOptionalGLTF(url?: string, priority = 0): Promise<GLTF | null> {
  return url ? loadGLTF(url, priority).catch(() => null) : Promise.resolve(null);
}

/**
 * Loads and caches a static model asset by its manifest key.
 */
export async function loadAsset(name: AssetKey, priority = 0): Promise<THREE.Group> {
  const cached = assetCache.get(name);
  if (cached) return cached.clone(true);

  const gltf = await loadGLTF(await resolveAssetUrl(name), priority);
  const root = gltf.scene;
  applyShadows(root, true, true);
  assetCache.set(name, root);
  return root.clone(true);
}


