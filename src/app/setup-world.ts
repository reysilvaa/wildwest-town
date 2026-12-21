import * as THREE from "three";
import type { initScene } from "@/core/engine/scene.js";
import { bootstrapTownPhysics } from "@/core/physics/bootstrap.js";
import { initAudio } from "@/core/audio/audio.js";
import { worldEvents } from "@/core/engine/events.js";
import { initDesertGround } from "@/world/terrain/ground.js";
import { loadWorld } from "@/world/town/town.js";
import { initRailwayOutpost } from "@/world/town/railway.js";
import { initClouds } from "@/world/weather/clouds.js";
import { initWeather } from "@/world/weather/weather.js";
import { initParticleEffects } from "@/world/weather/particles.js";
import { spawnTownNPCs } from "@/entities/npc/npc.js";
import { initTumbleweeds } from "@/entities/wildlife/tumbleweed.js";
import { initHawks } from "@/entities/wildlife/hawk.js";
import { initHorses } from "@/entities/horse/horse.js";
import { initStagecoach } from "@/entities/vehicles/stagecoach.js";
import { initTrain } from "@/entities/vehicles/train.js";

export type SceneContext = ReturnType<typeof initScene>;

export function setupWorld(
  engine: SceneContext,
  hooks: {
    onTownReady: () => void;
  }
) {
  const { scene, camera, renderer, controls, sunLight, hemiLight } = engine;
  const audio = initAudio();
  const buildingBoxes: THREE.Box3[] = [];
  const ground = initDesertGround(scene);

  let npcsRef: ReturnType<typeof spawnTownNPCs> = [];

  const world = loadWorld(scene, controls, camera, renderer, buildingBoxes, {
    waitUntilReady: async (townRoot) => {
      bootstrapTownPhysics(townRoot);
      const waitNpcs = new Promise<void>((resolve) => {
        const deadline = performance.now() + 6000;
        const check = () => {
          const ready = npcsRef.length > 0 && npcsRef.every((n) => Boolean(n.model?.root));
          if (ready || performance.now() >= deadline) resolve();
          else setTimeout(check, 80);
        };
        check();
      });
      await Promise.all([
        waitNpcs,
        renderer.compileAsync(scene, camera).catch(() => {}),
      ]);
    },
    onLoad: () => {
      setTimeout(() => hooks.onTownReady(), 350);
    },
  });

  const clouds = initClouds(scene);
  const particles = initParticleEffects(scene);
  const tumbleweeds = initTumbleweeds(scene);
  const hawks = initHawks(scene);
  const horses = initHorses(scene, {
    onHoofDust: particles.spawnHoofDust,
    camera,
    onHoovesUpdate: (dist, speed) => audio.updateHooves(dist, speed),
  });
  const stagecoach = initStagecoach(scene, {
    onDust: particles.spawnHoofDust,
    onArrive: (pos) => {
      worldEvents.emit("vehicle:arrived", {
        vehicle: "stagecoach",
        pos: { x: pos.x, y: pos.y, z: pos.z },
      });
    },
  });
  initRailwayOutpost(scene);
  const train = initTrain(scene);

  const weather = initWeather(scene, sunLight, hemiLight, {
    camera,
    buildingBoxes,
    onTimeChange: (time) => audio.setTimeOfDay(time),
    onConditionChange: (c) => audio.setRain(c === "rain"),
    onThunder: () => audio.playThunder(),
    onIndoorLightChange: (v) => world.setIndoorLighting(v),
  });
  audio.setTimeOfDay(weather.getState().timeOfDay);

  const npcs = spawnTownNPCs(scene, buildingBoxes, camera, world.getBuildings);
  npcsRef = npcs;

  worldEvents.on("vehicle:arrived", ({ vehicle, pos }) => {
    if (vehicle === "train") audio.playTrainWhistle();
    else audio.playChurchBell();
    const maxDisembark = vehicle === "train" ? 2 : 1;
    let count = 0;
    for (const n of npcs) {
      if (n.getState() === "DEPARTED") {
        n.arriveFromGate();
        n.teleport(pos.x + 2.2, pos.y, pos.z + count * 1.6);
        if (++count >= maxDisembark) break;
      }
    }
  });
  worldEvents.on("shot:fired", ({ pos }) => {
    audio.playGunshot();
    if (pos) {
      horses.damageAt(new THREE.Vector3(pos.x, pos.y, pos.z));
      setTimeout(() => particles.spawnBloodPool(pos.x, pos.y, pos.z), 450);
    }
  });

  return {
    audio,
    buildingBoxes,
    ground,
    world,
    clouds,
    particles,
    tumbleweeds,
    hawks,
    horses,
    stagecoach,
    train,
    weather,
    npcs,
  };
}

export type WorldContext = ReturnType<typeof setupWorld>;
