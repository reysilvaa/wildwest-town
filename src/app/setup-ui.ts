import * as THREE from "three";
import { worldEvents } from "@/core/engine/events.js";
import { registerCommands } from "@/core/engine/commands.js";
import { getQualityPreset } from "@/core/engine/quality.js";
import { gameStore } from "@/core/state/store.js";
import { isTypingTarget } from "@/systems/control/keyboard.js";
import { KEYBINDS } from "@/core/constants/keybinds.js";
import { initNPCControl } from "@/systems/control/npc.js";
import { initCameraController } from "@/systems/control/camera.js";
import { requestAIDialogue } from "@/systems/services/ai-dialogue.js";
import { initConversationManager } from "@/entities/npc/conversation.js";
import { initAudioUI } from "@/ui/hud/audio.js";
import { initBubbleChat } from "@/ui/hud/bubble-chat.js";
import { initBuildingPanels } from "@/ui/hud/building-panel.js";
import { initPauseControl } from "@/ui/hud/pause.js";
import { initMobileExperience } from "@/ui/hud/mobile.js";
import { initPhotoMode } from "@/ui/hud/photo.js";
import { initBountyHUD } from "@/ui/hud/bounty-hud.js";
import { initNPCHud } from "@/ui/hud/npc-hud.js";
import { createBountySystem } from "@/systems/gameplay/bounty.js";
import { initSettingsMenu } from "@/ui/panels/settings.js";
import { initInspector } from "@/ui/panels/inspector.js";
import { initDevDebugMenu, type DevDebugController } from "@/ui/panels/debug-overlay.js";
import { initOnboarding } from "@/ui/panels/onboarding.js";
import { initPropPlacer } from "@/ui/builder/builder.js";
import type { SceneContext, WorldContext } from "@/app/setup-world.js";

export function setupUI(engine: SceneContext, w: WorldContext) {
  const { scene, camera, renderer, controls, render } = engine;
  const cameraController = initCameraController(camera, controls);

  const settingsMenu = initSettingsMenu({
    onToggleTime: () => w.weather.toggleTimeOfDay(),
    onToggleCondition: () => w.weather.toggleCondition(),
    onToggleCycle: () => w.weather.toggleAutoCycle(),
    onToggleMute: () => w.audio.toggleMute(),
    isMuted: () => w.audio.isMuted(),
  });
  const syncWeatherUI = () => {
    const { timeOfDay, condition, autoCycle } = gameStore.getState();
    settingsMenu.update(timeOfDay, condition, autoCycle);
  };
  syncWeatherUI();
  gameStore.subscribe((s) => `${s.timeOfDay}|${s.condition}|${s.autoCycle}`, syncWeatherUI);

  const applyGraphicsQuality = (q = gameStore.getState().quality) => {
    const preset = getQualityPreset(q);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.pixelRatioCap));
    renderer.shadowMap.enabled = preset.tier !== "low";
    renderer.shadowMap.needsUpdate = true;
    engine.setPostProcessing(preset.tier === "high");
  };
  applyGraphicsQuality();
  gameStore.subscribe((s) => s.quality, applyGraphicsQuality);

  initAudioUI({ onToggleMute: () => w.audio.toggleMute(), isMuted: () => w.audio.isMuted() });
  initMobileExperience();

  initBountyHUD();
  const bounty = createBountySystem();
  worldEvents.on("shot:fired", ({ pos }) => { if (pos) bounty.recordShotHit(); });
  worldEvents.on("vehicle:arrived", ({ vehicle }) => bounty.recordArrival(vehicle));

  const bubbleChat = initBubbleChat({ camera, headOffsetY: 1.45 });
  const buildingPanels = initBuildingPanels(w.world.getBuildings, (b) => {
    const camPos = b.entryPos.clone().add(new THREE.Vector3(7.5, 4.2, 7.5));
    controls.setLookAt(camPos.x, camPos.y, camPos.z, b.entryPos.x, b.entryPos.y + 1.8, b.entryPos.z, true);
  });

  const conversations = initConversationManager(
    w.npcs,
    bubbleChat,
    () => w.audio.playChurchBell(),
    (pos) => {
      w.audio.playGunshot();
      setTimeout(() => w.particles.spawnBloodPool(pos.x, pos.y, pos.z), 450);
    },
    () => {
      const ws = w.weather.getState();
      return { timeOfDay: ws.timeOfDay, weather: ws.condition };
    },
    requestAIDialogue
  );

  const photoMode = initPhotoMode(renderer.domElement, () => render(0));
  const propPlacer = initPropPlacer(scene, camera, renderer.domElement, { controls });
  const onboarding = initOnboarding({
    camera,
    controls,
    npcs: w.npcs,
    getBuildings: w.world.getBuildings,
    bubbleChat,
    onOpenTownBuilder: () => propPlacer.enterTownBuilder(true),
  });

  const npcControl = initNPCControl({
    controls,
    npcs: w.npcs,
    createHud: initNPCHud,
    getExtraNPCs: w.horses.getRiders,
    getHorseColliders: w.horses.getColliders,
    getDynamicBoxes: () => {
      const boxes: THREE.Box3[] = [];
      const sb = w.stagecoach.getColliderBox();
      if (sb) boxes.push(sb);
      const tb = w.train.getColliderBox();
      if (tb) boxes.push(tb);
      return boxes;
    },
    onToggleMount: w.horses.togglePlayerMount,
    getMountedHorsePose: w.horses.getPlayerHorsePose,
    onGunshot: (pos) => worldEvents.emit("shot:fired", { pos }),
    onFootstep: (dist) => w.audio.updateFootsteps(dist),
    onFootprint: (x, y, z, rotY, isLeft) =>
      w.particles.spawnFootprint(x, y, z, rotY, w.weather.getState().condition === "rain", isLeft),
    onDust: w.particles.spawnHoofDust,
  });

  const inspector = initInspector({
    scene,
    camera,
    controls,
    domElement: renderer.domElement,
    npcs: w.npcs,
    getExtraNPCs: w.horses.getRiders,
    getBuildings: w.world.getBuildings,
    getSaloonState: w.audio.getSaloonState,
    onNextSaloonTrack: w.audio.nextSaloonTrack,
    onControlNPC: npcControl.setTarget,
    getControlledNPC: npcControl.getTarget,
    onTalk: (npc) => {
      const partner = w.npcs.find((n) => n.id !== npc.id && n.model?.root.visible);
      if (partner) conversations.triggerPairConversation(npc, partner);
    },
    onAskNPC: async (npc, message) => {
      const ws = w.weather.getState();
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
    toggleRideHorse: () => w.horses.togglePlayerMount(controls.target),
    isRidingHorse: () => Boolean(w.horses.getPlayerHorsePose()),
    toggleBuildMode: () => propPlacer.toggle(),
    togglePhotoMode: () => photoMode.toggle(),
  });

  const pauseCtrl = initPauseControl();

  let inspectIdx = 0;
  Object.assign(window, {
    __npcs: w.npcs,
    inspectNPC: (i?: number) => inspector.inspectNPCByIndex(typeof i === "number" ? i : inspectIdx++),
    triggerConversation: (i = 0, j = 1) => {
      if (w.npcs[i] && w.npcs[j]) conversations.triggerPairConversation(w.npcs[i]!, w.npcs[j]!);
    },
    triggerDuel: () => {
      const res = conversations.triggerStandoff();
      if (res) {
        const mid = res.npcA.getPosition().clone().add(res.npcB.getPosition()).multiplyScalar(0.5);
        controls.setLookAt(mid.x + 6.5, mid.y + 3.2, mid.z + 6.5, mid.x, mid.y + 1.3, mid.z, true);
      }
    },
  });

  window.addEventListener("keydown", (e) => {
    if (isTypingTarget(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === KEYBINDS.duel) (window as unknown as { triggerDuel: () => void }).triggerDuel();
    else if (k === KEYBINDS.pause) pauseCtrl.toggle();
  });

  let stats: { update: () => void } | null = null;
  let devDebug: DevDebugController | null = null;
  if (import.meta.env.DEV) {
    import("stats-gl").then(({ default: Stats }) => {
      const s = new Stats({ trackGPU: true, trackHz: true });
      s.init(renderer);
      s.dom.style.top = "auto";
      s.dom.style.bottom = "8px";
      s.dom.style.left = "8px";
      document.body.appendChild(s.dom);
      stats = s;
    });
    devDebug = initDevDebugMenu({
      scene,
      buildingBoxes: w.buildingBoxes,
      getBuildings: w.world.getBuildings,
      getDynamicBoxes: () => {
        const b = w.stagecoach.getColliderBox();
        return b ? [b] : [];
      },
      getHorseColliders: () => w.horses.getColliders(),
      getNPCs: () => w.npcs,
    });
  }

  return {
    cameraController,
    settingsMenu,
    bubbleChat,
    buildingPanels,
    conversations,
    propPlacer,
    onboarding,
    npcControl,
    inspector,
    pauseCtrl,
    devDebug,
    updateStats: () => stats?.update(),
  };
}

export type UIContext = ReturnType<typeof setupUI>;
