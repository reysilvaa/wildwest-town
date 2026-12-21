import { smoothstep } from "@/core/math/math.js";

/**
 * Pure procedural terrain height function (Core math layer — zero Three.js/world dependency).
 */
export function getGroundHeightOnly(
  x: number,
  z: number,
  tcX = 10,
  tcZ = -5,
  flatRadius = 85
): number {
  const dist = Math.hypot(x - tcX, z - tcZ);
  if (dist < flatRadius) return 0.0;
  const t = Math.min(1, Math.max(0, (dist - flatRadius) / 70));
  const blend = smoothstep(t);
  const dunes =
    Math.sin(x * 0.022 + z * 0.015) * 3.2 +
    Math.cos(x * 0.012 - z * 0.018) * 2.6 +
    Math.sin(dist * 0.018) * 1.5;
  let mesa = 0;
  if (dist > 220) {
    const mesaNoise = Math.sin(x * 0.007) * Math.cos(z * 0.007);
    if (mesaNoise > 0.35) {
      mesa = Math.min(28, (mesaNoise - 0.35) * 60);
    }
  }
  return blend * (dunes + mesa);
}
