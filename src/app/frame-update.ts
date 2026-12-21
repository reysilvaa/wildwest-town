import { CrowdWorld } from "@/core/physics/crowd.js";
import { gameStore } from "@/core/state/store.js";
import { updateNPCLanterns } from "@/entities/npc/lantern.js";
import { updateSpatialAudio } from "@/systems/gameplay/spatial-audio.js";
import type { SceneContext, WorldContext } from "@/app/setup-world.js";
import type { UIContext } from "@/app/setup-ui.js";

/**
 * Per-frame simulation & UI update runner.
 */
export function createFrameUpdater(engine: SceneContext, w: WorldContext, ui: UIContext) {
  let arrivalTimer = 18;
  let npcStepTimer = 0;
  let npcStepLeft = false;
  let spatialAudioTimer = 0;
  const npcEnv = { isRaining: false, isNight: false };

  return function updateFrame(dt: number): void {
    const { scene, camera, controls } = engine;
    const wState = w.weather.getState();
    const paused = gameStore.getState().paused;
    const mountedHorse = w.horses.getPlayerHorsePose();

    if (!paused && ui.npcControl.update(dt)) {
      // Handled by npcControl
    } else if (paused || !mountedHorse) {
      ui.cameraController.update(dt);
    } else {
      const backX = mountedHorse.position.x - Math.sin(mountedHorse.rotationY) * 6.5;
      const backZ = mountedHorse.position.z - Math.cos(mountedHorse.rotationY) * 6.5;
      controls.setLookAt(
        backX,
        mountedHorse.position.y + 3.4,
        backZ,
        mountedHorse.position.x,
        mountedHorse.position.y + 1.5,
        mountedHorse.position.z,
        false
      );
    }

    if (!paused) {
      w.ground.update(dt, wState.condition === "rain");
      w.world.update(dt);
      w.weather.update(dt);
      w.audio.update(dt);
      CrowdWorld.getInstance().update(dt);

      npcEnv.isRaining = wState.condition === "rain";
      npcEnv.isNight = wState.timeOfDay === "night";
      npcStepTimer -= dt;
      const emitNpcSteps = npcStepTimer <= 0;
      if (emitNpcSteps) {
        npcStepTimer = 0.42;
        npcStepLeft = !npcStepLeft;
      }
      for (let i = 0; i < w.npcs.length; i++) {
        const n = w.npcs[i];
        if (!n) continue;
        n.update(dt, npcEnv);
        if (emitNpcSteps && n.model?.root.visible && n.getState() === "WALK") {
          const p = n.getPosition();
          if (camera.position.distanceToSquared(p) < 625) {
            w.particles.spawnFootprint(p.x, p.y, p.z, n.model.root.rotation.y, npcEnv.isRaining, npcStepLeft);
          }
        }
      }
      spatialAudioTimer -= dt;
      if (spatialAudioTimer <= 0) {
        spatialAudioTimer = 0.1;
        updateSpatialAudio(camera.position, controls.target, w.world.getBuildings(), w.npcs, w.audio);
      }

      arrivalTimer -= dt;
      if (arrivalTimer <= 0) {
        arrivalTimer = 16 + Math.random() * 18;
        const departed = w.npcs.find((n) => n.getState() === "DEPARTED");
        if (departed) departed.arriveFromGate();
      }
      w.horses.update(dt, w.npcs);
      w.stagecoach.update(dt);
      w.train.update(dt);
      const nightLevel = wState.timeOfDay === "night" ? 1 : wState.timeOfDay === "sunset" ? 0.55 : 0;
      updateNPCLanterns(scene, w.npcs, camera, wState.timeOfDay === "night" ? 1 : wState.timeOfDay === "sunset" ? 0.4 : 0);
      ui.conversations.update(dt, wState.timeOfDay === "day" && wState.condition === "clear");
      w.tumbleweeds.update(dt, w.buildingBoxes, wState.condition === "dust" ? 2.4 : 1);
      w.hawks.update(dt);
      w.particles.update(dt, nightLevel);
      w.clouds.update(dt, wState);
    }

    ui.bubbleChat.update(camera, paused ? 0 : dt);
    ui.buildingPanels.update(camera);
    ui.propPlacer.update();
    ui.inspector.update(dt);
    ui.devDebug?.update();
    controls.update(dt);
  };
}
