import * as THREE from "three";
import { QUALITY } from "@/core/engine/quality.js";

export interface GameLoopOptions {
  renderer: THREE.WebGLRenderer;
  render: (dt: number) => void;
  setPostProcessing: (enabled: boolean) => void;
  onFrame: (dt: number) => void;
  onAfterRender?: () => void;
}

/**
 * Manages requestAnimationFrame, Timer, tab visibility pause/resume,
 * shadow-map throttling, and automatic runtime FPS quality degradation.
 */
export function startGameLoop(opts: GameLoopOptions): void {
  const timer = new THREE.Timer();
  let shadowTimer = 0;
  let shadowInterval = QUALITY.shadowUpdateInterval;
  let fpsFrames = 0;
  let fpsTime = 0;
  let perfLevel = 0;
  let rafId = 0;

  function animate(): void {
    if (document.hidden) {
      rafId = 0;
      return;
    }
    rafId = requestAnimationFrame(animate);
    timer.update();
    const dt = Math.min(timer.getDelta(), 0.1);

    opts.onFrame(dt);

    shadowTimer += dt;
    if (shadowTimer >= shadowInterval) {
      shadowTimer = 0;
      opts.renderer.shadowMap.needsUpdate = true;
    }

    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 3.0) {
      const fps = fpsFrames / fpsTime;
      fpsFrames = 0;
      fpsTime = 0;
      if (fps < 28 && perfLevel < 2) {
        perfLevel++;
        if (perfLevel === 1) {
          opts.setPostProcessing(false);
          opts.renderer.setPixelRatio(Math.min(opts.renderer.getPixelRatio(), 0.75));
          shadowInterval = Math.max(shadowInterval, 0.25);
        } else {
          opts.renderer.shadowMap.enabled = false;
        }
      }
    }

    opts.render(dt);
    opts.onAfterRender?.();
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !rafId) {
      timer.reset();
      animate();
    }
  });

  animate();
}
