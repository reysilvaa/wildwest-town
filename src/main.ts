import * as THREE from "three";
import { initScene } from "@/core/scene.js";
import { CollisionWorld } from "@/core/collision.js";
import { CrowdWorld } from "@/core/crowd.js";
import { initAudio } from "@/core/audio.js";
import { initAudioUI } from "@/control/audio-ui.js";
import { initCameraController } from "@/control/camera.js";
import { initDesertGround } from "@/environment/terrain/ground.js";
import { loadWorld } from "@/environment/world/town.js";
import { initClouds } from "@/environment/weather/clouds.js";
import { initWeather } from "@/environment/weather/weather.js";
import { initParticleEffects } from "@/environment/weather/particles.js";
import { spawnTownNPCs } from "@/entities/npc/npc.js";
import { updateNPCLanterns } from "@/entities/npc/lantern.js";
import { initConversationManager } from "@/entities/npc/conversation.js";
import { initTumbleweeds } from "@/entities/tumbleweed.js";
import { initHawks } from "@/entities/hawks.js";
import { initHorses } from "@/entities/horse/index.js";
import { initBubbleChat } from "@/ui/bubble-chat.js";
import { initBuildingPanels } from "@/ui/building-panel.js";
import { initInspector } from "@/ui/inspector.js";
import { initMobileExperience } from "@/ui/mobile.js";
import { QUALITY } from "@/core/quality.js";
import { initOnboarding } from "@/ui/onboarding.js";

const { scene, camera, renderer, controls, sunLight, hemiLight, render, setPostProcessing } = initScene();
const cameraController = initCameraController(camera, controls);
const audio = initAudio();

const buildingBoxes: THREE.Box3[] = [];
const ground = initDesertGround(scene);
const world = loadWorld(scene, controls, camera, renderer, buildingBoxes, {
  onLoad: (townRoot) => {
    CollisionWorld.getInstance().setSurfaceMeshes(world.getBuildings().map((b) => b.root));
    // Build BVH trees incrementally (8 meshes/frame) so startup never freezes
    const bvhQueue: THREE.BufferGeometry[] = [];
    const seenGeos = new Set<THREE.BufferGeometry>();
    townRoot.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const geo = (child as THREE.Mesh).geometry;
        if (geo && !seenGeos.has(geo)) {
          seenGeos.add(geo);
          bvhQueue.push(geo);
        }
      }
    });
    const buildBvhSlice = () => {
      for (let k = 0; k < 8 && bvhQueue.length > 0; k++) {
        bvhQueue.pop()?.computeBoundsTree?.();
      }
      if (bvhQueue.length > 0) requestAnimationFrame(buildBvhSlice);
    };
    requestAnimationFrame(buildBvhSlice);

    // Defer NavMesh build to next frame + pre-compile shaders async
    setTimeout(() => {
      void CrowdWorld.getInstance().initFromScene(townRoot);
      void renderer.compileAsync(scene, camera);
    }, 60);
    setTimeout(() => onboarding.startIfFirstVisit(), 450);
  },
});
const clouds = initClouds(scene);
const particles = initParticleEffects(scene);
const tumbleweeds = initTumbleweeds(scene);
const hawks = initHawks(scene);
const horses = initHorses(scene, {
  onHoofDust: particles.spawnHoofDust,
  onHoofStep: (hx, hz) => audio.playHoofStep(Math.hypot(camera.position.x - hx, camera.position.z - hz)),
});

const weather = initWeather(scene, sunLight, hemiLight, {
  camera,
  buildingBoxes,
  onTimeChange: (time) => audio.setTimeOfDay(time),
  onConditionChange: (c) => audio.setRain(c === "rain"),
  onThunder: () => audio.playThunder(),
  onIndoorLightChange: (v) => world.setIndoorLighting(v),
  onToggleMute: () => audio.toggleMute(),
  isMuted: () => audio.isMuted(),
});
audio.setTimeOfDay(weather.getState().timeOfDay);
initAudioUI({ onToggleMute: () => audio.toggleMute(), isMuted: () => audio.isMuted() });
initMobileExperience();

const npcs = spawnTownNPCs(scene, buildingBoxes, camera, world.getBuildings);
const bubbleChat = initBubbleChat({ camera, headOffsetY: 1.45 });
const buildingPanels = initBuildingPanels(world.getBuildings);
const conversations = initConversationManager(npcs, bubbleChat);
const onboarding = initOnboarding({ camera, controls, npcs, getBuildings: world.getBuildings, bubbleChat });
const inspector = initInspector({
  scene,
  camera,
  controls,
  domElement: renderer.domElement,
  npcs,
  getExtraNPCs: horses.getRiders,
  getBuildings: world.getBuildings,
  onTalk: (npc) => {
    const partner = npcs.find((n) => n.id !== npc.id && n.model?.root.visible);
    if (partner) conversations.triggerPairConversation(npc, partner);
  },
});

let inspectIdx = 0;
Object.assign(window, {
  __npcs: npcs,
  inspectNPC: (i?: number) => inspector.inspectNPCByIndex(typeof i === "number" ? i : inspectIdx++),
  triggerConversation: (i = 0, j = 1) => {
    if (npcs[i] && npcs[j]) conversations.triggerPairConversation(npcs[i]!, npcs[j]!);
  },
});

const clock = new THREE.Clock();
let shadowTimer = 0;
let shadowInterval = QUALITY.shadowUpdateInterval;
let fpsFrames = 0;
let fpsTime = 0;
let perfLevel = 0;
let rafId = 0;

let stats: { update: () => void } | null = null;
if (import.meta.env.DEV) {
  import("stats-gl").then(({ default: Stats }) => {
    const s = new Stats({ trackGPU: true, trackHz: true });
    s.init(renderer);
    document.body.appendChild(s.dom);
    stats = s;
  });
}

function animate() {
  if (document.hidden) {
    rafId = 0;
    return;
  }
  rafId = requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  const wState = weather.getState();

  cameraController.update(dt);
  ground.update(dt, wState.condition === "rain");
  world.update(dt);
  weather.update(dt);
  audio.update(dt);
  CrowdWorld.getInstance().update(dt);
  const npcEnv = { isRaining: wState.condition === "rain", isNight: wState.timeOfDay === "night" };
  for (let i = 0; i < npcs.length; i++) npcs[i]?.update(dt, npcEnv);
  horses.update(dt, npcs);
  updateNPCLanterns(
    scene,
    npcs,
    camera,
    wState.timeOfDay === "night" ? 1 : wState.timeOfDay === "sunset" ? 0.4 : 0
  );
  conversations.update(dt);
  bubbleChat.update(camera, dt);
  buildingPanels.update(camera);
  inspector.update(dt);
  tumbleweeds.update(dt, buildingBoxes);
  hawks.update(dt);
  particles.update(dt);
  clouds.update(dt, wState);
  controls.update(dt);

  // Throttle dynamic shadow map updates based on hardware tier + runtime FPS
  shadowTimer += dt;
  if (shadowTimer >= shadowInterval) {
    shadowTimer = 0;
    renderer.shadowMap.needsUpdate = true;
  }

  // Dynamic runtime degradation if FPS stays low
  fpsFrames++;
  fpsTime += dt;
  if (fpsTime >= 3.0) {
    const fps = fpsFrames / fpsTime;
    fpsFrames = 0;
    fpsTime = 0;
    if (fps < 28 && perfLevel < 2) {
      perfLevel++;
      if (perfLevel === 1) {
        setPostProcessing(false);
        renderer.setPixelRatio(Math.min(renderer.getPixelRatio(), 0.75));
        shadowInterval = Math.max(shadowInterval, 0.25);
      } else {
        renderer.shadowMap.enabled = false;
      }
    }
  }

  render(dt);
  stats?.update();
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !rafId) {
    clock.getDelta();
    animate();
  }
});

animate();
