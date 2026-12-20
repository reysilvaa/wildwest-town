export interface PauseController {
  isPaused: () => boolean;
  toggle: () => void;
  setPaused: (value: boolean) => void;
}

export function initPauseControl(): PauseController {
  let paused = false;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.style.cssText =
    "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:1200;padding:6px 14px;" +
    "border-radius:999px;border:1px solid rgba(255,248,236,0.35);background:rgba(28,18,12,0.78);" +
    "color:#fff8ec;font:600 12px/1 system-ui,sans-serif;letter-spacing:.04em;cursor:pointer;" +
    "backdrop-filter:blur(6px);transition:background .15s,border-color .15s";

  const sync = () => {
    btn.textContent = paused ? "▶ PAUSED (P)" : "⏸ Pause (P)";
    btn.style.background = paused ? "rgba(139,37,0,0.92)" : "rgba(28,18,12,0.78)";
    btn.style.borderColor = paused ? "rgba(255,220,170,0.8)" : "rgba(255,248,236,0.35)";
  };

  const setPaused = (value: boolean) => {
    paused = value;
    sync();
  };

  const toggle = () => setPaused(!paused);

  sync();
  btn.addEventListener("click", toggle);
  document.body.appendChild(btn);
  (window as unknown as { togglePause: () => void }).togglePause = toggle;

  return { isPaused: () => paused, toggle, setPaused };
}
