import * as THREE from "three";
import { IS_MOBILE } from "@/core/engine/platform.js";
import { getGroundHeightOnly } from "@/core/math/terrain-height.js";

export interface RainSystem {
  points: THREE.Object3D;
  update: (dt: number, isRaining: boolean, targetOpacity: number) => void;
}

export function initRain(scene: THREE.Scene, onThunder?: () => void): RainSystem {
  const rainCount = IS_MOBILE ? 900 : 2400;
  const rangeX = 96;
  const rangeY = 42;
  const rangeZ = 96;

  // 3D wind-slanted rain streaks (2 vertices per drop: tail -> head)
  const positions = new Float32Array(rainCount * 6);
  const velocities = new Float32Array(rainCount);
  const streakLen = new Float32Array(rainCount);

  for (let i = 0; i < rainCount; i++) {
    const x = (Math.random() - 0.4) * rangeX + 10;
    const y = Math.random() * rangeY;
    const z = (Math.random() - 0.5) * rangeZ;
    velocities[i] = 32 + Math.random() * 18;
    streakLen[i] = 0.42 + Math.random() * 0.48;
    const i6 = i * 6;
    positions[i6] = x;
    positions[i6 + 1] = y;
    positions[i6 + 2] = z;
    positions[i6 + 3] = x;
    positions[i6 + 4] = y - streakLen[i]!;
    positions[i6 + 5] = z;
  }

  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0x9ab2c9,
    transparent: true,
    opacity: 0,
    blending: THREE.NormalBlending,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.visible = false;
  rainLines.frustumCulled = false;
  scene.add(rainLines);

  // Subtle ground rain-splash mist where drops hit the desert floor
  const splashCount = IS_MOBILE ? 50 : 120;
  const splashPos = new Float32Array(splashCount * 3);
  const splashAge = new Float32Array(splashCount);
  for (let i = 0; i < splashCount; i++) {
    const sx = (Math.random() - 0.4) * 70 + 10;
    const sz = (Math.random() - 0.5) * 70;
    splashPos[i * 3] = sx;
    splashPos[i * 3 + 1] = getGroundHeightOnly(sx, sz) + 0.08;
    splashPos[i * 3 + 2] = sz;
    splashAge[i] = Math.random();
  }
  const splashGeo = new THREE.BufferGeometry();
  splashGeo.setAttribute("position", new THREE.BufferAttribute(splashPos, 3));
  const splashTex = new THREE.TextureLoader().load("/ui/rain-splash.png");
  splashTex.colorSpace = THREE.SRGBColorSpace;
  const splashMat = new THREE.PointsMaterial({
    color: 0xd9e8fa,
    size: 0.42,
    map: splashTex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const splashPoints = new THREE.Points(splashGeo, splashMat);
  splashPoints.visible = false;
  splashPoints.frustumCulled = false;
  scene.add(splashPoints);

  let windTime = 0;
  let lightningTimer = 7 + Math.random() * 9;
  let lightningFlash = 0;
  const tempWhite = new THREE.Color(0xeaf2ff);

  function update(dt: number, isRaining: boolean, targetOpacity: number): void {
    const destOpacity = isRaining ? targetOpacity * 0.26 : 0;
    rainMat.opacity += (destOpacity - rainMat.opacity) * Math.min(1, 3.5 * dt);
    rainLines.visible = rainMat.opacity > 0.01;
    splashPoints.visible = rainLines.visible;
    splashMat.opacity = rainMat.opacity * 0.7;

    if (!rainLines.visible) return;

    windTime += dt;
    const windSpeedX = 5.5 + Math.sin(windTime * 0.65) * 2.5;
    const windSpeedZ = -2.2 + Math.cos(windTime * 0.45) * 1.2;

    for (let i = 0; i < rainCount; i++) {
      const i6 = i * 6;
      const vel = velocities[i]!;
      const len = streakLen[i]!;
      let x = positions[i6]! + windSpeedX * dt;
      let y = positions[i6 + 1]! - vel * dt;
      let z = positions[i6 + 2]! + windSpeedZ * dt;

      if (y < 0) {
        x = (Math.random() - 0.4) * rangeX + 10;
        y = rangeY + Math.random() * 6;
        z = (Math.random() - 0.5) * rangeZ;
      }

      const slopeScale = len / vel;
      positions[i6] = x;
      positions[i6 + 1] = y;
      positions[i6 + 2] = z;
      positions[i6 + 3] = x + windSpeedX * slopeScale;
      positions[i6 + 4] = y - len;
      positions[i6 + 5] = z + windSpeedZ * slopeScale;
    }
    (rainGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;

    for (let i = 0; i < splashCount; i++) {
      splashAge[i] = splashAge[i]! + dt * 4.5;
      if (splashAge[i]! >= 1) {
        splashAge[i] = 0;
        const sx = (Math.random() - 0.4) * 70 + 10;
        const sz = (Math.random() - 0.5) * 70;
        splashPos[i * 3] = sx;
        splashPos[i * 3 + 1] = getGroundHeightOnly(sx, sz) + 0.06;
        splashPos[i * 3 + 2] = sz;
      } else {
        splashPos[i * 3 + 1] = splashPos[i * 3 + 1]! + dt * 0.45;
      }
    }
    (splashGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;

    lightningTimer -= dt;
    if (lightningTimer <= 0) {
      lightningFlash = 0.22;
      lightningTimer = 6 + Math.random() * 11;
      onThunder?.();
    }

    if (lightningFlash > 0) {
      lightningFlash -= dt;
      // Double-flicker storm flash
      const flicker = lightningFlash > 0.14 || (lightningFlash < 0.09 && lightningFlash > 0.02);
      if (flicker && scene.fog && (scene.fog as THREE.FogExp2).color) {
        (scene.fog as THREE.FogExp2).color.lerp(tempWhite, 0.45);
      }
    }
  }

  return { points: rainLines, update };
}
