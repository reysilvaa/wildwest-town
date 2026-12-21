import { IS_MOBILE } from "@/core/engine/platform.js";

type QualityTier = "low" | "medium" | "high";

export interface QualityPreset {
  readonly tier: QualityTier;
  readonly gpu: string;
  readonly antialias: boolean;
  readonly pixelRatioCap: number;
  readonly shadowMapSize: number;
  readonly shadowUpdateInterval: number;
  readonly castShadowProps: boolean;
  readonly maxNPCs: number;
  readonly townLightPool: number;
  readonly lanternLightPool: number;
  readonly loadStaticTownLights: boolean;
  readonly shaftLodDist: number;
}

const PRESETS: Record<QualityTier, Omit<QualityPreset, "tier" | "gpu">> = {
  low: {
    antialias: false,
    pixelRatioCap: IS_MOBILE ? 0.85 : 0.9,
    shadowMapSize: 512,
    shadowUpdateInterval: 0.25,
    castShadowProps: false,
    maxNPCs: 10,
    townLightPool: 3,
    lanternLightPool: 3,
    loadStaticTownLights: false,
    shaftLodDist: 90,
  },
  medium: {
    antialias: true,
    pixelRatioCap: 1.0,
    shadowMapSize: 1024,
    shadowUpdateInterval: 0.125,
    castShadowProps: false,
    maxNPCs: 14,
    townLightPool: 4,
    lanternLightPool: 5,
    loadStaticTownLights: false,
    shaftLodDist: 120,
  },
  high: {
    antialias: true,
    pixelRatioCap: 1.25,
    shadowMapSize: 1024,
    shadowUpdateInterval: 0.066,
    castShadowProps: true,
    maxNPCs: 18,
    townLightPool: 6,
    lanternLightPool: 6,
    loadStaticTownLights: true,
    shaftLodDist: 140,
  },
};

function detectGPU(): string {
  if (typeof document === "undefined") return "";
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) return "";
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? "") : "";
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return renderer;
  } catch {
    return "";
  }
}

function detectQualityTier(gpu: string): QualityTier {
  if (IS_MOBILE) return "low";

  const cores = navigator.hardwareConcurrency || 4;
  const memGB = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const isSoftware = /swiftshader|llvmpipe|softpipe|basic render/i.test(gpu);
  const isDedicated = /nvidia|geforce|rtx|gtx|quadro|radeon rx|rx \d|arc a\d|apple m[1-9]\s*(pro|max|ultra)/i.test(gpu);
  const isWeakIntegrated = /intel.*(hd|uhd)|mali|adreno|powervr|mesa intel/i.test(gpu);

  if (isSoftware || cores <= 4 || memGB <= 4 || (isWeakIntegrated && cores <= 6)) {
    return "low";
  }
  if (isDedicated && cores >= 8 && memGB >= 8) {
    return "high";
  }
  return "medium";
}

const detectedGPU = detectGPU();
const detectedTier = detectQualityTier(detectedGPU);

export const QUALITY: QualityPreset = {
  tier: detectedTier,
  gpu: detectedGPU,
  ...PRESETS[detectedTier],
};
