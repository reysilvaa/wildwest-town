import * as THREE from "three";
import { initScene } from "@/core/scene.js";
import { CollisionWorld } from "@/core/collision.js";
import { CrowdWorld } from "@/core/crowd.js";
import { initRagdollPhysics } from "@/core/ragdoll.js";
import { initAudio } from "@/core/audio.js";
import { initAudioUI } from "@/ui/audio.js";
import { isTypingTarget } from "@/control/keyboard.js";
import { initNPCControl } from "@/control/npc.js";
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
import { initHawks } from "@/entities/hawk.js";
import { initHorses } from "@/entities/horse/horse.js";
import { initStagecoach } from "@/entities/stagecoach.js";
import { initRailway } from "@/entities/train.js";
import { initBubbleChat } from "@/ui/bubble-chat.js";
import { requestAIDialogue } from "@/services/ai-dialogue.js";
import { initBuildingPanels } from "@/ui/building-panel.js";
import { initInspector } from "@/ui/inspector.js";
import { initPauseControl } from "@/ui/pause.js";
import { initDevDebugMenu, type DevDebugController } from "@/ui/debug-overlay.js";
import { initMobileExperience } from "@/ui/mobile.js";
import { QUALITY } from "@/core/quality.js";
import { initOnboarding } from "@/ui/onboarding.js";
import { initPhotoMode } from "@/ui/photo.js";
import { initPropPlacer } from "@/ui/builder.js";
import { registerCommands } from "@/core/commands.js";
import { updateSpatialAudio } from "@/gameplay/spatial-audio.js";

const { scene, camera, renderer, controls, sunLight, hemiLight, render, setPostProcessing } = initScene();
const cameraController = initCameraController(camera, controls);
const audio = initAudio();

const buildingBoxes: THREE.Box3[] = [];
const ground = initDesertGround(scene);
const world = loadWorld(scene, controls, camera, renderer, buildingBoxes, {
  onLoad: (townRoot) => {
    CollisionWorld.getInstance().setSurfaceMeshes([townRoot]);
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
      void initRagdollPhysics();
      void renderer.compileAsync(scene, camera);
    }, 60);
    setTimeout(() => onboarding.start(true), 350);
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
    audio.playChurchBell();
    const departed = npcs.find((n) => n.getState() === "DEPARTED");
    if (departed) {
      departed.arriveFromGate();
      departed.teleport(pos.x + 2.2, pos.y, pos.z);
    }
  },
});
const railway = initRailway(scene, {
  onArrive: () => audio.playChurchBell(),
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
const buildingPanels = initBuildingPanels(world.getBuildings, (b) => {
  const camPos = b.entryPos.clone().add(new THREE.Vector3(7.5, 4.2, 7.5));
  controls.setLookAt(camPos.x, camPos.y, camPos.z, b.entryPos.x, b.entryPos.y + 1.8, b.entryPos.z, true);
});
const conversations = initConversationManager(
  npcs,
  bubbleChat,
  () => audio.playChurchBell(),
  (pos) => {
    audio.playGunshot();
    setTimeout(() => particles.spawnBloodPool(pos.x, pos.y, pos.z), 450);
  },
  () => {
    const ws = weather.getState();
    return { timeOfDay: ws.timeOfDay, weather: ws.condition };
  }
);
const photoMode = initPhotoMode(renderer.domElement, () => render(0));
const propPlacer = initPropPlacer(scene, camera, renderer.domElement, { controls });
const onboarding = initOnboarding({
  camera,
  controls,
  npcs,
  getBuildings: world.getBuildings,
  bubbleChat,
  onOpenTownBuilder: () => propPlacer.enterTownBuilder(true),
});
const npcControl = initNPCControl({
  controls,
  npcs,
  getExtraNPCs: horses.getRiders,
  getHorseColliders: horses.getColliders,
  getDynamicBoxes: () => {
    const boxes: THREE.Box3[] = [];
    const sb = stagecoach.getColliderBox();
    if (sb) boxes.push(sb);
    const tb = railway.getColliderBox();
    if (tb) boxes.push(tb);
    return boxes;
  },
  onToggleMount: horses.togglePlayerMount,
  getMountedHorsePose: horses.getPlayerHorsePose,
  onGunshot: (pos) => {
    audio.playGunshot();
    if (pos) setTimeout(() => particles.spawnBloodPool(pos.x, pos.y, pos.z), 450);
  },
  onFootstep: (dist) => audio.updateFootsteps(dist),
  onFootprint: (x, y, z, rotY, isLeft) =>
    particles.spawnFootprint(x, y, z, rotY, weather.getState().condition === "rain", isLeft),
  onDust: particles.spawnHoofDust,
});

const inspector = initInspector({
  scene,
  camera,
  controls,
  domElement: renderer.domElement,
  npcs,
  getExtraNPCs: horses.getRiders,
  getBuildings: world.getBuildings,
  getSaloonState: audio.getSaloonState,
  onNextSaloonTrack: audio.nextSaloonTrack,
  onControlNPC: npcControl.setTarget,
  getControlledNPC: npcControl.getTarget,
  onTalk: (npc) => {
    const partner = npcs.find((n) => n.id !== npc.id && n.model?.root.visible);
    if (partner) conversations.triggerPairConversation(npc, partner);
  },
  onAskNPC: async (npc, message) => {
    const ws = weather.getState();
    const reply = await requestAIDialogue({
      speaker: npc.name,
      listener: "Stranger",
      location: npc.getCurrentActivity(),
      previousLine: message,
      timeOfDay: ws.timeOfDay,
      weather: ws.condition,
    });
    bubbleChat.showBubble(npc.id, npc.name, reply, () => npc.getPosition(), 6.0);
    return reply;
  },
});

registerCommands({
  toggleRideHorse: () => horses.togglePlayerMount(controls.target),
  isRidingHorse: () => Boolean(horses.getPlayerHorsePose()),
  toggleBuildMode: () => propPlacer.toggle(),
  togglePhotoMode: () => photoMode.toggle(),
});

let inspectIdx = 0;
Object.assign(window, {
  __npcs: npcs,
  inspectNPC: (i?: number) => inspector.inspectNPCByIndex(typeof i === "number" ? i : inspectIdx++),
  triggerConversation: (i = 0, j = 1) => {
    if (npcs[i] && npcs[j]) conversations.triggerPairConversation(npcs[i]!, npcs[j]!);
  },
  triggerDuel: () => {
    const res = conversations.triggerStandoff();
    if (res) {
      const mid = res.npcA.getPosition().clone().add(res.npcB.getPosition()).multiplyScalar(0.5);
      controls.setLookAt(mid.x + 6.5, mid.y + 3.2, mid.z + 6.5, mid.x, mid.y + 1.3, mid.z, true);
    }
  },
});

const pauseCtrl = initPauseControl();

window.addEventListener("keydown", (e) => {
  if (isTypingTarget(e.target)) return;
  const k = e.key.toLowerCase();
  if (k === "u") (window as unknown as { triggerDuel: () => void }).triggerDuel();
  else if (k === "p") pauseCtrl.toggle();
});

const timer = new THREE.Timer();
let shadowTimer = 0;
let shadowInterval = QUALITY.shadowUpdateInterval;
let fpsFrames = 0;
let fpsTime = 0;
let perfLevel = 0;
let arrivalTimer = 18;
let npcStepTimer = 0;
let npcStepLeft = false;
let rafId = 0;

let stats: { update: () => void } | null = null;
let devDebug: DevDebugController | null = null;
if (import.meta.env.DEV) {
  import("stats-gl").then(({ default: Stats }) => {
    const s = new Stats({ trackGPU: true, trackHz: true });
    s.init(renderer);
    document.body.appendChild(s.dom);
    stats = s;
  });
  devDebug = initDevDebugMenu({
    scene,
    buildingBoxes,
    getBuildings: world.getBuildings,
    getDynamicBoxes: () => {
      const b = stagecoach.getColliderBox();
      return b ? [b] : [];
    },
    getHorseColliders: () => horses.getColliders(),
    getNPCs: () => npcs,
  });
}

function animate() {
  if (document.hidden) {
    rafId = 0;
    return;
  }
  rafId = requestAnimationFrame(animate);
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.1);
  const wState = weather.getState();

  const paused = pauseCtrl.isPaused();
  const mountedHorse = horses.getPlayerHorsePose();
  if (!paused && npcControl.update(dt)) {
    // Handled by npcControl
  } else if (paused || !mountedHorse) {
    cameraController.update(dt);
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
    ground.update(dt, wState.condition === "rain");
    world.update(dt);
    weather.update(dt);
    audio.update(dt);
    CrowdWorld.getInstance().update(dt);
    const npcEnv = { isRaining: wState.condition === "rain", isNight: wState.timeOfDay === "night" };
    npcStepTimer -= dt;
    const emitNpcSteps = npcStepTimer <= 0;
    if (emitNpcSteps) {
      npcStepTimer = 0.42;
      npcStepLeft = !npcStepLeft;
    }
    for (let i = 0; i < npcs.length; i++) {
      const n = npcs[i];
      if (!n) continue;
      n.update(dt, npcEnv);
      if (emitNpcSteps && n.model?.root.visible && n.getState() === "WALK") {
        const p = n.getPosition();
        if (camera.position.distanceToSquared(p) < 625) {
          particles.spawnFootprint(p.x, p.y, p.z, n.model.root.rotation.y, npcEnv.isRaining, npcStepLeft);
        }
      }
    }
    updateSpatialAudio(camera.position, controls.target, world.getBuildings(), npcs, audio);

    // Dynamic town population: travelers periodically arrive from frontier gates when departed slots exist
    arrivalTimer -= dt;
    if (arrivalTimer <= 0) {
      arrivalTimer = 16 + Math.random() * 18;
      const departed = npcs.find((n) => n.getState() === "DEPARTED");
      if (departed) departed.arriveFromGate();
    }
    horses.update(dt, npcs);
    stagecoach.update(dt);
    railway.update(dt);
    const nightLevel = wState.timeOfDay === "night" ? 1 : wState.timeOfDay === "sunset" ? 0.55 : 0;
    updateNPCLanterns(scene, npcs, camera, wState.timeOfDay === "night" ? 1 : wState.timeOfDay === "sunset" ? 0.4 : 0);
    conversations.update(dt, wState.timeOfDay === "day" && wState.condition === "clear");
    tumbleweeds.update(dt, buildingBoxes, wState.condition === "dust" ? 2.4 : 1);
    hawks.update(dt);
    particles.update(dt, nightLevel);
    clouds.update(dt, wState);
  }
  bubbleChat.update(camera, paused ? 0 : dt);
  buildingPanels.update(camera);
  propPlacer.update();
  inspector.update(dt);
  devDebug?.update();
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
    timer.reset();
    animate();
  }
});

animate();
