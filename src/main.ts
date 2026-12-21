import { initScene } from "@/core/engine/scene.js";
import { startGameLoop } from "@/core/engine/loop.js";
import { setupWorld } from "@/app/setup-world.js";
import { setupUI, type UIContext } from "@/app/setup-ui.js";
import { createFrameUpdater } from "@/app/frame-update.js";

const engine = initScene();
let ui: UIContext | null = null;

const world = setupWorld(engine, {
  onTownReady: () => ui?.onboarding.start(true),
  onWeatherStateChange: (t, c, a) => ui?.settingsMenu.update(t, c, a),
});

ui = setupUI(engine, world);

startGameLoop({
  renderer: engine.renderer,
  render: engine.render,
  setPostProcessing: engine.setPostProcessing,
  onFrame: createFrameUpdater(engine, world, ui),
  onAfterRender: ui.updateStats,
});
