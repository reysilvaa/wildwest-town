import { KEYBINDS } from "@/core/constants/keybinds.js";

const activeKeys = new Set<string>();

export function isTypingTarget(el: EventTarget | null): boolean {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  );
}

window.addEventListener("keydown", (e) => {
  if (isTypingTarget(e.target)) return;
  activeKeys.add(e.code);
  activeKeys.add(e.key.toLowerCase());
});

window.addEventListener("focusin", (e) => {
  if (isTypingTarget(e.target)) activeKeys.clear();
});

window.addEventListener("blur", () => activeKeys.clear());

window.addEventListener("keyup", (e) => {
  activeKeys.delete(e.code);
  activeKeys.delete(e.key.toLowerCase());
});

export function isPressed(...keys: string[]): boolean {
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k && activeKeys.has(k)) return true;
  }
  return false;
}

/**
 * Reads normalized movement input axes from WASD / Arrow keys + Shift sprint (Single Source of Truth).
 */
export function getMoveInput(): { fwd: number; turn: number; sprint: boolean } {
  const fwd = (isPressed(...KEYBINDS.moveForward) ? 1 : 0) - (isPressed(...KEYBINDS.moveBackward) ? 1 : 0);
  const turn = (isPressed(...KEYBINDS.moveLeft) ? 1 : 0) - (isPressed(...KEYBINDS.moveRight) ? 1 : 0);
  return { fwd, turn, sprint: isPressed(...KEYBINDS.sprint) && fwd > 0 };
}
