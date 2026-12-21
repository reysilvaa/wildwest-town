import { isTypingTarget } from "@/systems/control/keyboard.js";
import { KEYBINDS } from "@/core/constants/keybinds.js";

export interface AudioUIHandlers {
  onToggleMute: () => boolean;
  isMuted: () => boolean;
}

export function initAudioUI(handlers: AudioUIHandlers): { update: () => void } {
  window.addEventListener("keydown", (e) => {
    if (isTypingTarget(e.target)) return;
    if (e.key.toLowerCase() === KEYBINDS.mute) {
      handlers.onToggleMute();
      update();
    }
  });

  function update(): void {
    const muted = handlers.isMuted();
    if (typeof (window as unknown as { __updateAudioUI?: (muted: boolean) => void }).__updateAudioUI === "function") {
      (window as unknown as { __updateAudioUI: (muted: boolean) => void }).__updateAudioUI(muted);
    }
  }

  update();

  return { update };
}
