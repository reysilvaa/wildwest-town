/**
 * Single Source of Truth for keyboard shortcuts across Rey01.
 */
export const KEYBINDS = {
  moveForward: ["w", "arrowup"],
  moveBackward: ["s", "arrowdown"],
  moveLeft: ["a", "arrowleft"],
  moveRight: ["d", "arrowright"],
  moveUp: ["KeyE", "e", "Space"],
  moveDown: ["KeyQ", "q"],
  sprint: ["shift", "ShiftLeft", "ShiftRight"],
  pause: "escape",
  photoMode: "f6",
  duel: "u",
  buildMode: "b",
  gridSnap: "g",
  undo: "z",
  mute: "m",
  debugOverlay: "f3",
  mount: "e",
  wave: "g",
  cancel: "escape",
} as const;
